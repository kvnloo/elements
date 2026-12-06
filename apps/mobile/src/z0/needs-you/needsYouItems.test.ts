import { RuntimeRequestId, type ScopedThreadRef } from "@t3tools/contracts";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { buildHeroDock, resolveNeedsYou } from "@t3tools/z0-cards/needs-you";
import { describe, expect, it } from "vite-plus/test";

import { selectInlineLines, toNeedsYouItems } from "./needsYouItems";

const entry = (
  id: string,
  requestKind: ChildThreadApproval["approval"]["requestKind"],
  extra: Partial<ChildThreadApproval["approval"]> = {},
): ChildThreadApproval => ({
  thread: { environmentId: "env", threadId: `t-${id}` } as unknown as ScopedThreadRef,
  title: `Thread ${id}`,
  approval: {
    requestId: RuntimeRequestId.make(id),
    requestKind,
    createdAt: "2026-12-05T00:00:00Z",
    responseCapability: "live",
    ...extra,
  },
});

describe("needs-you items", () => {
  const items = toNeedsYouItems([
    entry("a", "file-read"),
    entry("b", "file-read"),
    entry("c", "command"),
    entry("d", "file-read", { fullAccessOverride: "ask_rule" }),
  ]);

  it("bulk-approves only plain file reads", () => {
    expect(buildHeroDock(items).bulkApprovable.map((item) => item.threadId)).toEqual([
      "t-a",
      "t-b",
    ]);
  });

  it("shows the risky approval first and reaches 0 pending when all resolve", () => {
    const dock = buildHeroDock(items);
    expect(dock.pending).toBe(4);
    expect(dock.hero?.risk).toBe("high");
    expect(
      buildHeroDock(
        resolveNeedsYou(
          items,
          items.map((item) => item.id),
        ),
      ).label,
    ).toBe("All clear");
  });
});

describe("selectInlineLines", () => {
  it("returns one stable reference when a card has no lines", () => {
    expect(selectInlineLines({}, "a")).toBe(selectInlineLines({}, "b"));
    expect(selectInlineLines({}, undefined)).toBe(selectInlineLines({}, "a"));
  });
  it("returns the stored lines", () => {
    const lines = ["x"];
    expect(selectInlineLines({ a: lines }, "a")).toBe(lines);
  });
});
