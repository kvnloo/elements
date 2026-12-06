import { describe, expect, it } from "vite-plus/test";

import { routeCard, NATIVE_CARD_KINDS } from "./envelope.ts";
import { buildHeroDock, resolveNeedsYou, type NeedsYouItem } from "./needsYou.ts";

const base = {
  schema: "taku.feed-card/1",
  id: "c1",
  createdAt: "2026-12-05T00:00:00Z",
  title: "t",
};

describe("routeCard", () => {
  it("routes all eight native kinds", () => {
    const bodies: Record<string, unknown> = {
      metric: { value: "42" },
      list: { rows: [{ label: "a" }] },
      chart: { points: [1, 2, 3] },
      approval: { question: "ok?", requestId: "r1" },
      app: { appId: "ci", state: "green" },
      "needs-you": { reason: "stuck" },
      receipt: { verb: "merged", summary: "PR 1" },
      "media-diff": { mode: "diff", additions: 3 },
    };
    expect(Object.keys(bodies).sort()).toEqual([...NATIVE_CARD_KINDS].sort());
    for (const [kind, body] of Object.entries(bodies)) {
      expect(routeCard({ ...base, kind, body }).route).toBe("native");
    }
  });
  it("maps ephemeral-ui kit kinds and sends unknown kinds to the webview lane", () => {
    expect(routeCard({ ...base, kind: "graph", body: { points: [1, 2] } }).route).toBe("native");
    expect(routeCard({ ...base, kind: "weird-mcp", body: {} })).toMatchObject({ route: "webview" });
  });
  it("rejects bad schema, bad bodies and unsafe image uris without throwing", () => {
    expect(routeCard(null).route).toBe("reject");
    expect(routeCard({ ...base, schema: "x", kind: "metric", body: {} }).route).toBe("reject");
    expect(routeCard({ ...base, kind: "chart", body: { points: [1, "x", NaN] } }).route).toBe(
      "reject",
    );
    expect(
      routeCard({ ...base, kind: "media-diff", body: { mode: "image", uri: "javascript:1" } })
        .route,
    ).toBe("reject");
  });
});

const item = (id: string, over: Partial<NeedsYouItem> = {}): NeedsYouItem => ({
  id,
  threadId: `t-${id}`,
  kind: "approval",
  title: id,
  reason: "r",
  waitingSince: 100,
  risk: "low",
  ...over,
});

describe("hero dock", () => {
  it("puts high risk first, offers bulk approve only for low-risk approvals", () => {
    const dock = buildHeroDock([
      item("a"),
      item("b", { risk: "high" }),
      item("c", { kind: "input" }),
    ]);
    expect(dock.hero?.id).toBe("b");
    expect(dock.next?.id).toBe("a");
    expect(dock.bulkApprovable.map((i) => i.id)).toEqual(["a"]);
    expect(dock.label).toBe("3 need you");
  });
  it("pending drops to 0 after bulk approve and resolving is idempotent", () => {
    const items = [item("a"), item("b", { waitingSince: 50 })];
    const dock = buildHeroDock(items);
    const after = resolveNeedsYou(
      items,
      dock.bulkApprovable.map((i) => i.id),
    );
    expect(buildHeroDock(after).pending).toBe(0);
    expect(buildHeroDock(resolveNeedsYou(after, ["a"])).label).toBe("All clear");
  });
  it("dedupes ids", () => {
    expect(buildHeroDock([item("a"), item("a")]).pending).toBe(1);
  });
});
