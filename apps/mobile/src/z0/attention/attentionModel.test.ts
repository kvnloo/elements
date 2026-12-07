import { RuntimeRequestId, type ThreadPullRequestLink } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  approveWithBiometric,
  castAvailable,
  castToRipple,
  registerApprovalGate,
  registerCastHandler,
  resolveApprovalGate,
  subscribeCastHandler,
  swipeApproveReceipt,
  type ApprovalGate,
  type SwipeApproval,
} from "./attentionActions";
import {
  attentionCardVisible,
  deriveAttention,
  pickAttentionPullRequest,
  resolveZeroKeyboardMode,
} from "./attentionModel";

function link(
  number: number,
  linkedAt: string,
  snapshot: Partial<NonNullable<ThreadPullRequestLink["snapshot"]>> | null,
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "kvnloo/elements",
    number,
    url: `https://github.com/kvnloo/elements/pull/${number}`,
    source: "agent",
    linkedAt,
    stack: null,
    snapshot:
      snapshot === null
        ? null
        : {
            state: "open",
            title: `PR ${number}`,
            headBranch: "feat/x",
            baseBranch: "staging",
            isDraft: false,
            updatedAt: null,
            syncedAt: linkedAt,
            ...snapshot,
          },
  } as ThreadPullRequestLink;
}

const thread = (
  pullRequests: ReadonlyArray<ThreadPullRequestLink>,
  hasPendingApprovals = false,
) => ({
  title: "Fix orb",
  hasPendingApprovals,
  pullRequests,
});

describe("attention model", () => {
  it("prefers the open PR, then the newest link", () => {
    const pr = pickAttentionPullRequest([
      link(1, "2026-12-01T00:00:00Z", { state: "merged" }),
      link(2, "2026-12-02T00:00:00Z", { state: "open" }),
      link(3, "2026-12-03T00:00:00Z", { state: "open", additions: 10, deletions: 2 }),
    ]);
    expect(pr?.number).toBe(3);
    expect(pr?.diff).toEqual({ additions: 10, deletions: 2, files: null });
  });

  it("keeps an unreported diff unknown instead of zero", () => {
    expect(pickAttentionPullRequest([link(4, "2026-12-01T00:00:00Z", null)])?.diff).toBeNull();
    expect(pickAttentionPullRequest([])).toBeNull();
  });

  it("ranks approvals over red CI over running checks", () => {
    const failing = [link(5, "2026-12-01T00:00:00Z", { checksState: "failing" })];
    expect(deriveAttention(thread(failing, true), 0)).toMatchObject({
      tone: "decide",
      approvals: 1,
      headline: "Needs your approval",
    });
    expect(deriveAttention(thread(failing), 3).headline).toBe("3 approvals waiting");
    expect(deriveAttention(thread(failing), 0)).toMatchObject({
      tone: "broken",
      headline: "PR #5: CI failing",
    });
    const pending = [link(6, "2026-12-01T00:00:00Z", { checksState: "pending" })];
    expect(deriveAttention(thread(pending), 0).tone).toBe("waiting");
    const changes = [link(7, "2026-12-01T00:00:00Z", { reviewDecision: "changes-requested" })];
    expect(deriveAttention(thread(changes), 0).headline).toBe("PR #7: changes requested");
    const merged = [link(8, "2026-12-01T00:00:00Z", { state: "merged", checksState: "failing" })];
    expect(deriveAttention(thread(merged), 0)).toMatchObject({
      tone: "calm",
      headline: "PR #8 merged",
    });
  });

  it("shows the card only when it has something to show", () => {
    expect(attentionCardVisible(deriveAttention(thread([]), 0))).toBe(false);
    expect(attentionCardVisible(deriveAttention(thread([], true), 0))).toBe(true);
  });
});

describe("zero-keyboard composer mode", () => {
  const idle = {
    enabled: true,
    keyboardRequested: false,
    focused: false,
    hasContent: false,
    voiceActive: false,
    hasAttachments: false,
    editingQueued: false,
    sheetOpen: false,
  };

  it("collapses an idle composer behind the flag only", () => {
    expect(resolveZeroKeyboardMode(idle)).toBe("collapsed");
    expect(resolveZeroKeyboardMode({ ...idle, enabled: false })).toBe("full");
  });

  it("never hides typed, dictated or attached work", () => {
    for (const key of [
      "keyboardRequested",
      "focused",
      "hasContent",
      "voiceActive",
      "hasAttachments",
      "editingQueued",
      "sheetOpen",
    ] as const) {
      expect(resolveZeroKeyboardMode({ ...idle, [key]: true })).toBe("full");
    }
  });
});

describe("swipe approve", () => {
  const approval: SwipeApproval = {
    requestId: RuntimeRequestId.make("r1"),
    responseCapability: "live",
  };
  const gate = (
    canAuthenticate: boolean,
    outcome: Awaited<ReturnType<ApprovalGate["authenticate"]>>,
  ) => ({
    canAuthenticate: () => canAuthenticate,
    authenticate: vi.fn(async () => outcome),
  });

  it("approves only after a biometric pass", async () => {
    const respond = vi.fn(async () => true);
    const passing = gate(true, "success");
    await expect(
      approveWithBiometric({ approval, gate: passing, title: "Approve", respond }),
    ).resolves.toBe("approved");
    expect(respond).toHaveBeenCalledWith(approval.requestId, "accept");
  });

  it("reports a rejected or failed send instead of claiming approval", async () => {
    const run = (respond: () => Promise<boolean>) =>
      approveWithBiometric({ approval, gate: gate(true, "success"), title: "Approve", respond });
    await expect(run(async () => false)).resolves.toBe("send-failed");
    await expect(run(() => Promise.reject(new Error("offline")))).resolves.toBe("send-failed");
    expect(swipeApproveReceipt("send-failed")).toBe("Approval didn't send");
  });

  it("does not approve on cancel, failure, missing lock or non-live requests", async () => {
    const respond = vi.fn(async () => true);
    const run = (g: ApprovalGate, a = approval) =>
      approveWithBiometric({ approval: a, gate: g, title: "Approve", respond });
    await expect(run(gate(true, "cancelled"))).resolves.toBe("cancelled");
    await expect(run(gate(true, "failed"))).resolves.toBe("failed");
    await expect(run(gate(true, "unavailable"))).resolves.toBe("no-lock");
    const noLock = gate(false, "success");
    await expect(run(noLock)).resolves.toBe("no-lock");
    expect(noLock.authenticate).not.toHaveBeenCalled();
    await expect(
      run(gate(true, "success"), { ...approval, responseCapability: "not_resumable" }),
    ).resolves.toBe("not-live");
    await expect(
      approveWithBiometric({ approval: null, gate: gate(true, "success"), title: "", respond }),
    ).resolves.toBe("nothing-pending");
    const throwing = {
      canAuthenticate: () => true,
      authenticate: () => Promise.reject(new Error("x")),
    };
    await expect(run(throwing)).resolves.toBe("failed");
    expect(respond).not.toHaveBeenCalled();
    expect(swipeApproveReceipt("cancelled")).toBeNull();
  });

  it("lets the biometric-gate module replace the default gate", () => {
    const fallback = gate(true, "success");
    const keystore = gate(true, "success");
    expect(resolveApprovalGate(fallback)).toBe(fallback);
    const unregister = registerApprovalGate(keystore);
    expect(resolveApprovalGate(fallback)).toBe(keystore);
    unregister();
    expect(resolveApprovalGate(fallback)).toBe(fallback);
  });
});

describe("cast seam", () => {
  let unregister: (() => void) | null = null;
  afterEach(() => unregister?.());

  it("reports unavailable until surface-sync registers, then forwards the target", async () => {
    const target = { surface: "ripple" as const, environment_id: "env", thread_id: "t1" };
    expect(castAvailable()).toBe(false);
    await expect(castToRipple(target)).resolves.toBe("unavailable");
    const handler = vi.fn(async () => true);
    const listener = vi.fn();
    const unsubscribe = subscribeCastHandler(listener);
    unregister = registerCastHandler(handler);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(castAvailable()).toBe(true);
    await expect(castToRipple(target)).resolves.toBe("cast");
    expect(handler).toHaveBeenCalledWith(target);
    unregister();
    expect(castAvailable()).toBe(false);
  });

  it("turns a rejected or false handler into failed", async () => {
    const target = { surface: "ripple" as const, environment_id: "env", thread_id: "t1" };
    unregister = registerCastHandler(async () => {
      throw new Error("offline");
    });
    await expect(castToRipple(target)).resolves.toBe("failed");
    unregister = registerCastHandler(async () => false);
    await expect(castToRipple(target)).resolves.toBe("failed");
  });
});
