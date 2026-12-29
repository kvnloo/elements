import { p256 } from "@noble/curves/p256";
import { sha256 } from "@noble/hashes/sha256";
import { describe, expect, it } from "vite-plus/test";

import {
  isApprovalSubmissionUncertainError,
  BIOMETRIC_STRONG,
  createBiometricGate,
  parseApprovalEnrollLink,
  type ApprovalRequest,
  type BiometricDevice,
} from "./biometric-gate";

const origin = "https://0.taila30dc.ts.net:8791";
const enrollLink = `z0approve://enroll?url=${encodeURIComponent(origin)}&code=c0de_abcdefghijklmnop&label=S25`;

/** Fake device: an in-memory vault whose auth-gated reads call `fingerprint()` like BiometricPrompt. */
function device(fingerprint: () => boolean = () => true, level = BIOMETRIC_STRONG) {
  const items = new Map<string, { value: string; gated: boolean }>();
  const prompts: string[] = [];
  const dev: BiometricDevice = {
    capability: async () => ({ hasHardware: true, isEnrolled: true, level }),
    vault: {
      get: async (key, gate) => {
        const item = items.get(key);
        if (!item) return null;
        if (item.gated) {
          if (!gate) throw new Error("gated item read without biometric");
          prompts.push(gate.prompt);
          if (!fingerprint()) throw new Error("User canceled the authentication");
        }
        return item.value;
      },
      set: async (key, value, gated) => void items.set(key, { value, gated }),
      remove: async (key) => void items.delete(key),
    },
  };
  return { dev, items, prompts };
}

function broker() {
  const calls: Array<{ path: string; body?: Record<string, unknown>; auth?: string }> = [];
  let publicKey: Uint8Array | null = null;
  let keyCounter = 0;
  let failNextEnroll = false;
  const fetcher = async (url: string, init?: RequestInit) => {
    const path = url.slice(origin.length);
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
    calls.push({ path, body, auth });
    if (path === "/v1/approvals/enroll") {
      if (failNextEnroll) {
        failNextEnroll = false;
        return Response.json({ error: "expired_enroll_code" }, { status: 410 });
      }
      keyCounter += 1;
      publicKey = Uint8Array.from(atob(String(body?.public_key)), (c) => c.charCodeAt(0));
      return Response.json({
        key_id: `k_${keyCounter}`,
        token: `tok_phone_${keyCounter}`,
        assurance: "keystore-wrapped",
      });
    }
    if (path.endsWith("/decide")) {
      if (body?.decision === "deny")
        return Response.json({ status: "denied", reason: body.reason });
      const sig = Uint8Array.from(atob(String(body?.signature)), (c) => c.charCodeAt(0));
      const ok = p256.verify(
        sig,
        sha256(new TextEncoder().encode(approval.challenge)),
        publicKey!.slice(-65),
      );
      return ok
        ? Response.json({ status: "approved" })
        : Response.json({ error: "bad" }, { status: 403 });
    }
    if (path === "/v1/approvals/pending") return Response.json({ approvals: [approval] });
    return Response.json({ error: "nope" }, { status: 404 });
  };
  return {
    calls,
    fetcher,
    spki: () => publicKey,
    failNextEnroll: () => {
      failNextEnroll = true;
    },
  };
}

const approval: ApprovalRequest = {
  id: "apr_0123456789abcdef",
  kind: "merge",
  title: "Merge PR 26",
  detail: "kvnloo/elements#26",
  challenge: "z0live-approval/v1\napr_0123456789abcdef\nnonce\napprove\nab\n1796600060",
  expires_at: 1796600060,
};
const now = () => 1796600000_000;

describe("parseApprovalEnrollLink", () => {
  it("accepts the desktop's one-time enrol link for a tailnet https origin only", () => {
    expect(parseApprovalEnrollLink(enrollLink)).toEqual({
      origin,
      code: "c0de_abcdefghijklmnop",
      label: "S25",
    });
    expect(parseApprovalEnrollLink(enrollLink.replace("ts.net", "evil.com"))).toBeNull();
    expect(
      parseApprovalEnrollLink(enrollLink.replace("code=c0de_abcdefghijklmnop", "code=short")),
    ).toBeNull();
    expect(parseApprovalEnrollLink("z0live://pair?url=x&token=y")).toBeNull();
  });
});

describe("biometric gate", () => {
  it("enrols a P-256 key that only a fingerprint can release, and stores no secret in plain storage", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    const out = await gate.enroll(enrollLink);
    expect(out).toEqual({ keyId: "k_1", assurance: "keystore-wrapped" });
    const spki = b.spki()!;
    expect(spki.length).toBe(91);
    expect(b.calls[0]?.body).toMatchObject({
      code: "c0de_abcdefghijklmnop",
      assurance: "keystore-wrapped",
      platform: "android",
    });
    const gatedKeys = [...items.values()].filter((v) => v.gated);
    expect(gatedKeys).toHaveLength(1);
    const plain = [...items.values()]
      .filter((v) => !v.gated)
      .map((v) => v.value)
      .join();
    expect(plain).not.toContain(gatedKeys[0]!.value);
    expect(await gate.isEnrolled()).toBe(true);
  });

  it("refuses to enrol without a strong (class 3) biometric", async () => {
    const { dev } = device(() => true, 2);
    await expect(
      createBiometricGate(dev, broker().fetcher, now).enroll(enrollLink),
    ).rejects.toThrow(/fingerprint/i);
  });

  it("one fingerprint signs the exact challenge and approves", async () => {
    const { dev, prompts } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(prompts).toEqual(["Approve: Merge PR 26"]);
    const decide = b.calls.at(-1)!;
    expect(decide.path).toBe(`/v1/approvals/${approval.id}/decide`);
    expect(decide.auth).toBe("Bearer tok_phone_1");
    expect(decide.body).toMatchObject({ decision: "approve", key_id: "k_1" });
  });

  it("fails closed: a cancelled or failed fingerprint denies", async () => {
    const { dev } = device(() => false);
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({
      status: "denied",
      reason: "biometric_cancelled",
    });
    expect(b.calls.at(-1)?.body).toEqual({ decision: "deny", reason: "biometric_cancelled" });
  });

  it("never prompts for an expired request", async () => {
    const { dev, prompts } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, () => approval.expires_at * 1000);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "expired" });
    expect(prompts).toEqual([]);
  });

  it("lists pending approvals with the phone token", async () => {
    const { dev } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    expect(await gate.pending()).toEqual([]);
    await gate.enroll(enrollLink);
    expect((await gate.pending()).map((a) => a.id)).toEqual([approval.id]);
  });

  it("clears both record and gated private key on unenroll", async () => {
    const { dev, items } = device();
    const gate = createBiometricGate(dev, broker().fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.isEnrolled()).toBe(true);
    await gate.unenroll();
    expect(await gate.isEnrolled()).toBe(false);
    expect(items.size).toBe(0);
  });

  it("preserves the working enrollment key when re-enrollment fails", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });

    b.failNextEnroll();
    await expect(gate.enroll(enrollLink)).rejects.toThrow(/expired_enroll_code/i);

    expect(await gate.isEnrolled()).toBe(true);
    expect([...items.values()].filter((v) => v.gated)).toHaveLength(1);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(b.calls.at(-1)?.body).toMatchObject({ decision: "approve", key_id: "k_1" });
  });

  it("replaces the key and removes the previous alias when re-enrollment succeeds", async () => {
    const { dev, items } = device();
    const b = broker();
    const gate = createBiometricGate(dev, b.fetcher, now);
    await gate.enroll(enrollLink);
    const second = await gate.enroll(enrollLink);
    expect(second).toEqual({ keyId: "k_2", assurance: "keystore-wrapped" });
    expect([...items.values()].filter((v) => v.gated)).toHaveLength(1);
    expect(await gate.approve(approval)).toEqual({ status: "approved" });
    expect(b.calls.at(-1)?.body).toMatchObject({ decision: "approve", key_id: "k_2" });
  });

  it("cancels an in-flight approval when deny is called during biometric authentication", async () => {
    const base = device();
    let releasePrompt!: (value: string | null) => void;
    let promptEnteredResolve!: () => void;
    const promptEntered = new Promise<void>((resolve) => {
      promptEnteredResolve = resolve;
    });
    const gatedDev: BiometricDevice = {
      capability: base.dev.capability,
      vault: {
        ...base.dev.vault,
        get: async (key, opts) => {
          const val = await base.dev.vault.get(key, opts);
          if (opts?.prompt) {
            return await new Promise<string | null>((resolve) => {
              releasePrompt = resolve;
              promptEnteredResolve();
            }).then(() => val);
          }
          return val;
        },
      },
    };
    const b = broker();
    const gate = createBiometricGate(gatedDev, b.fetcher, now);
    await gate.enroll(enrollLink);

    const phases: string[] = [];
    const approveP = gate.approve(approval, { onPhaseChange: (p) => phases.push(p) });
    await promptEntered;

    const denyOutcome = await gate.deny(approval, "dismissed");
    expect(denyOutcome).toEqual({ status: "denied", reason: "dismissed" });

    releasePrompt(null);
    const approveOutcome = await approveP;
    expect(approveOutcome).toEqual({ status: "denied", reason: "dismissed" });

    const decideCalls = b.calls.filter((c) => c.path.endsWith("/decide"));
    expect(decideCalls).toHaveLength(1);
    expect(decideCalls[0]?.body).toEqual({ decision: "deny", reason: "dismissed" });
    expect(phases).toEqual(["authenticating"]);
  });

  it("serializes deny after submission has already started and does not send a second decision", async () => {
    const base = device();
    const b = broker();
    let releaseDecide!: () => void;
    const heldFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/decide")) {
        await new Promise<void>((resolve) => {
          releaseDecide = resolve;
        });
      }
      return b.fetcher(url, init);
    };
    const gate = createBiometricGate(base.dev, heldFetch, now);
    await gate.enroll(enrollLink);

    const phases: string[] = [];
    let markSubmitting!: () => void;
    const submittingReached = new Promise<void>((resolve) => {
      markSubmitting = resolve;
    });
    const approveP = gate.approve(approval, {
      onPhaseChange: (p) => {
        phases.push(p);
        if (p === "submitting") markSubmitting();
      },
    });
    await submittingReached;

    const denyP = gate.deny(approval, "dismissed");
    releaseDecide();

    expect(await approveP).toEqual({ status: "approved" });
    expect(await denyP).toEqual({ status: "approved" });
    const decideCalls = b.calls.filter((c) => c.path.endsWith("/decide"));
    expect(decideCalls).toHaveLength(1);
    expect(decideCalls[0]?.body).toMatchObject({ decision: "approve" });
  });

  it("does not allow a second deny while biometric_cancelled denial is submitting", async () => {
    const base = device(() => false);
    const b = broker();
    let releaseDecide!: () => void;
    const heldFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/decide")) {
        await new Promise<void>((resolve) => {
          releaseDecide = resolve;
        });
      }
      return b.fetcher(url, init);
    };
    const gate = createBiometricGate(base.dev, heldFetch, now);
    await gate.enroll(enrollLink);

    const phases: string[] = [];
    let markSubmitting!: () => void;
    const submittingReached = new Promise<void>((resolve) => {
      markSubmitting = resolve;
    });
    const approveP = gate.approve(approval, {
      onPhaseChange: (p) => {
        phases.push(p);
        if (p === "submitting") markSubmitting();
      },
    });
    await submittingReached;

    const denyP = gate.deny(approval, "dismissed");
    releaseDecide();

    expect(await approveP).toEqual({ status: "denied", reason: "biometric_cancelled" });
    expect(await denyP).toEqual({ status: "denied", reason: "biometric_cancelled" });
    const decideCalls = b.calls.filter((c) => c.path.endsWith("/decide"));
    expect(decideCalls).toHaveLength(1);
    expect(decideCalls[0]?.body).toEqual({ decision: "deny", reason: "biometric_cancelled" });
  });

  it("has zero microtask cancellation gap when deny fires in the exact turn vault.get resolves", async () => {
    const base = device();
    let resolveVault!: (value: string | null) => void;
    let enteredVault!: () => void;
    const vaultEntered = new Promise<void>((resolve) => {
      enteredVault = resolve;
    });
    const racedDev: BiometricDevice = {
      capability: base.dev.capability,
      vault: {
        ...base.dev.vault,
        get: async (key, gate) => {
          const val = await base.dev.vault.get(key, gate);
          if (!gate) return val;
          enteredVault();
          return new Promise<string | null>((resolve) => {
            resolveVault = () => resolve(val);
          });
        },
      },
    };
    const b = broker();
    const gate = createBiometricGate(racedDev, b.fetcher, now);
    await gate.enroll(enrollLink);

    const approveP = gate.approve(approval);
    await vaultEntered;

    // Schedule vault resolution, then immediately fire deny() in the same turn (no await between).
    // Previously `await finishIfCancelled()` yielded a microtask after checking cancelled, letting
    // both approve and deny submit to /decide.
    resolveVault(null);
    const denyP = gate.deny(approval, "dismissed");

    const [approveRes, denyRes] = await Promise.all([approveP, denyP]);
    const decideCalls = b.calls.filter((c) => c.path.endsWith("/decide"));
    expect(decideCalls).toHaveLength(1);
    if (decideCalls[0]?.body?.decision === "deny") {
      expect(approveRes).toEqual({ status: "denied", reason: "dismissed" });
      expect(denyRes).toEqual({ status: "denied", reason: "dismissed" });
    } else {
      expect(approveRes).toEqual({ status: "approved" });
      expect(denyRes).toEqual({ status: "approved" });
    }
  });

  it("keeps ambiguous approve failures dismissal-only until reconciled by pending(), unlike definite 4xx rejections", async () => {
    const base = device();
    const b = broker();
    let decideMode: "network_error" | "http_500" | "http_400" | "normal" = "network_error";
    let pendingList: ApprovalRequest[] = [approval];
    const flakyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/decide")) {
        if (decideMode === "network_error") throw new TypeError("network connection lost");
        if (decideMode === "http_500")
          return Response.json({ error: "upstream_timeout" }, { status: 500 });
        if (decideMode === "http_400")
          return Response.json({ error: "bad_signature" }, { status: 400 });
      }
      if (url.endsWith("/v1/approvals/pending")) {
        return Response.json({ approvals: pendingList });
      }
      return b.fetcher(url, init);
    };

    const gate = createBiometricGate(base.dev, flakyFetch, now);
    await gate.enroll(enrollLink);

    // 1. Network failure marks submission uncertain and blocks both approve() and deny().
    expect(
      isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
    ).toBe(true);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);
    const decideCountBefore = b.calls.filter((c) => c.path.endsWith("/decide")).length;
    expect(
      isApprovalSubmissionUncertainError(
        await gate.deny(approval, "dismissed").catch((e: unknown) => e),
      ),
    ).toBe(true);
    expect(
      isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
    ).toBe(true);
    expect(b.calls.filter((c) => c.path.endsWith("/decide")).length).toBe(decideCountBefore);

    // Pending still returning the request keeps it uncertain; once absent it reconciles and clears.
    await gate.pending();
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);
    pendingList = [];
    await gate.pending();
    expect(gate.isSubmissionUncertain(approval.id)).toBe(false);

    // 2. HTTP 500 also marks submission uncertain.
    decideMode = "http_500";
    expect(
      isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
    ).toBe(true);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);
    await gate.pending();
    expect(gate.isSubmissionUncertain(approval.id)).toBe(false);

    // 3. Definite HTTP 400 rejection does NOT mark submission uncertain.
    decideMode = "http_400";
    await expect(gate.approve(approval)).rejects.toThrow("bad_signature");
    expect(gate.isSubmissionUncertain(approval.id)).toBe(false);
  });

  it("preserves uncertainty when pending() returns HTTP 200 with a failing or malformed JSON body", async () => {
    const base = device();
    const b = broker();
    let pendingMode: "body_timeout" | "malformed_shape" | "bad_entry" | "list" | "empty" = "list";
    let decideFails = true;
    const flakyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/decide") && decideFails) {
        throw new TypeError("connection reset after POST");
      }
      if (url.endsWith("/v1/approvals/pending")) {
        if (pendingMode === "body_timeout") {
          return {
            ok: true,
            status: 200,
            json: async () => {
              throw new Error("body read timed out");
            },
          } as unknown as Response;
        }
        if (pendingMode === "malformed_shape") {
          return Response.json({});
        }
        if (pendingMode === "bad_entry") {
          return Response.json({ approvals: [{ id: 123 }] });
        }
        return Response.json({ approvals: pendingMode === "list" ? [approval] : [] });
      }
      return b.fetcher(url, init);
    };

    const gate = createBiometricGate(base.dev, flakyFetch, now);
    await gate.enroll(enrollLink);

    expect(
      isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
    ).toBe(true);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);

    // Body read timeout on HTTP 200 must throw and preserve uncertainty.
    pendingMode = "body_timeout";
    await expect(gate.pending()).rejects.toThrow(/invalid response/i);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);

    // Malformed top-level JSON (missing approvals array) must throw and preserve uncertainty.
    pendingMode = "malformed_shape";
    await expect(gate.pending()).rejects.toThrow(/invalid pending approvals/i);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);

    // Malformed approval entry must throw and preserve uncertainty.
    pendingMode = "bad_entry";
    await expect(gate.pending()).rejects.toThrow(/invalid pending approval/i);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(true);

    // Decisions remain blocked until a valid response confirms absence.
    decideFails = false;
    expect(
      isApprovalSubmissionUncertainError(
        await gate.deny(approval, "dismissed").catch((e: unknown) => e),
      ),
    ).toBe(true);

    pendingMode = "empty";
    expect(await gate.pending()).toEqual([]);
    expect(gate.isSubmissionUncertain(approval.id)).toBe(false);
  });

  it("tracks uncertainty for ambiguous biometric_cancelled, explicit deny, and authenticating-cancel denials", async () => {
    // 1. Automatic biometric_cancelled denial with timed-out POST becomes uncertain instead of falsely succeeding.
    {
      const base = device(() => false);
      const b = broker();
      const flakyFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/decide")) throw new TypeError("timeout");
        return b.fetcher(url, init);
      };
      const gate = createBiometricGate(base.dev, flakyFetch, now);
      await gate.enroll(enrollLink);

      expect(
        isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
      ).toBe(true);
      expect(gate.isSubmissionUncertain(approval.id)).toBe(true);
      expect(
        isApprovalSubmissionUncertainError(await gate.deny(approval).catch((e: unknown) => e)),
      ).toBe(true);
    }

    // 2. Standalone explicit deny() with 500 or network loss tracks uncertainty and blocks re-decision.
    {
      const base = device();
      const b = broker();
      const flakyFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/decide")) return Response.json({ error: "gateway" }, { status: 502 });
        return b.fetcher(url, init);
      };
      const gate = createBiometricGate(base.dev, flakyFetch, now);
      await gate.enroll(enrollLink);

      expect(
        isApprovalSubmissionUncertainError(
          await gate.deny(approval, "dismissed").catch((e: unknown) => e),
        ),
      ).toBe(true);
      expect(gate.isSubmissionUncertain(approval.id)).toBe(true);
      expect(
        isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
      ).toBe(true);
    }

    // 3. Deny cancelling an authenticating approve() whose POST times out marks uncertain for both callers.
    {
      const base = device();
      let releasePrompt!: () => void;
      let promptEnteredResolve!: () => void;
      const promptEntered = new Promise<void>((resolve) => {
        promptEnteredResolve = resolve;
      });
      const gatedDev: BiometricDevice = {
        capability: base.dev.capability,
        vault: {
          ...base.dev.vault,
          get: async (key, opts) => {
            const val = await base.dev.vault.get(key, opts);
            if (opts?.prompt) {
              promptEnteredResolve();
              await new Promise<void>((resolve) => {
                releasePrompt = resolve;
              });
            }
            return val;
          },
        },
      };
      const b = broker();
      const flakyFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/decide")) throw new TypeError("socket closed");
        return b.fetcher(url, init);
      };
      const gate = createBiometricGate(gatedDev, flakyFetch, now);
      await gate.enroll(enrollLink);

      const approveP = gate.approve(approval);
      await promptEntered;
      const denyErr = await gate.deny(approval, "dismissed").catch((e: unknown) => e);
      expect(isApprovalSubmissionUncertainError(denyErr)).toBe(true);
      expect(gate.isSubmissionUncertain(approval.id)).toBe(true);

      releasePrompt();
      const approveErr = await approveP.catch((e: unknown) => e);
      expect(isApprovalSubmissionUncertainError(approveErr)).toBe(true);
      expect(
        isApprovalSubmissionUncertainError(await gate.approve(approval).catch((e: unknown) => e)),
      ).toBe(true);
    }
  });
});
