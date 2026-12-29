import { describe, expect, it } from "vite-plus/test";

import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { buildCallContextPayload, extractCallContext } from "./call-context";

function makeMessageEntry(id: string, role: "user" | "assistant", text: string): ThreadFeedEntry {
  return {
    type: "message",
    id,
    createdAt: "2026-12-05T12:00:00Z",
    message: {
      id: id as never,
      role,
      text,
      attachments: [],
      runId: null,
      streaming: false,
      visibility: "visible" as never,
      sourceThreadId: "thread-1" as never,
      createdAt: "2026-12-05T12:00:00Z",
      updatedAt: "2026-12-05T12:00:00Z",
    },
  };
}

describe("call-context", () => {
  it("extracts active thread metadata and trailing messages in chronological order", () => {
    const feed: ThreadFeedEntry[] = [
      ...Array.from({ length: 12 }, (_, index) =>
        makeMessageEntry(`m-${index}`, index % 2 === 0 ? "user" : "assistant", `turn ${index}`),
      ),
      {
        type: "sent-message",
        id: "sent-1",
        itemId: TurnItemId.make("sent-1"),
        createdAt: "2026-12-05T12:01:00Z",
        runId: null,
        text: "follow up question",
      },
    ];

    const ctx = extractCallContext({
      thread: {
        id: "thread-1",
        title: "Organize Products and Efforts",
        environmentId: "env-1",
      },
      projectTitle: "home",
      cwd: "/workspace/repos/home",
      branch: "main",
      feed,
    });

    expect(ctx).toBeDefined();
    expect(ctx?.screen).toBe("thread");
    expect(ctx?.threadId).toBe("thread-1");
    expect(ctx?.project).toBe("home");
    expect(ctx?.branch).toBe("main");
    expect(ctx?.recentMessages?.length).toBe(8);
    expect(ctx?.recentMessages?.[0]).toEqual({ role: "assistant", text: "turn 5" });
    expect(ctx?.recentMessages?.[7]).toEqual({ role: "user", text: "follow up question" });
  });

  it("extracts recent messages directly from projection messages when feed is omitted", () => {
    const ctx = extractCallContext({
      thread: { id: "thread-3", title: "Lean voice", environmentId: "env-1" },
      messages: [
        { role: "system", text: "ignored" },
        { role: "user", text: "first question" },
        { role: "assistant", text: "first answer" },
      ],
    });
    expect(ctx?.recentMessages).toEqual([
      { role: "user", text: "first question" },
      { role: "assistant", text: "first answer" },
    ]);
  });

  it("caps serialized payload within 6000 characters by dropping oldest messages first", () => {
    const longText = "x".repeat(450);
    const recentMessages = Array.from({ length: 24 }, (_, index) => ({
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `${index}:${longText}`,
    }));
    const payload = buildCallContextPayload({
      screen: "thread",
      threadId: "thread-2",
      title: "Large thread",
      environmentId: "env-2",
      project: "t3code",
      cwd: "/workspace/repos/t3code",
      branch: "feat/z0live",
      recentMessages,
    });

    expect(payload).toBeDefined();
    const serialized = JSON.stringify(payload);
    expect(serialized.length).toBeLessThanOrEqual(6000);
    const kept = payload?.recent_messages as ReadonlyArray<{ readonly text: string }>;
    expect(kept.at(-1)?.text.startsWith("23:")).toBe(true);
  });

  it("returns undefined for empty input and handles draft threads", () => {
    expect(extractCallContext({ thread: null })).toBeUndefined();
    expect(buildCallContextPayload(undefined)).toBeUndefined();
    const draft = extractCallContext({
      thread: { id: "draft-1", branch: "feat/new" },
      projectTitle: "dash",
      draft: true,
    });
    expect(draft).toEqual({
      screen: "draft-thread",
      threadId: "draft-1",
      project: "dash",
      branch: "feat/new",
    });
  });
});
