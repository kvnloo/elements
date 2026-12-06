import { describe, expect, it } from "vite-plus/test";

import {
  dock,
  FREE,
  MAX_INLINE_UPDATES,
  reconcile,
  resolveDrop,
  speechTarget,
  streamInline,
  type DockableCard,
} from "./orbDock.ts";
import {
  classifyStroke,
  resolveInk,
  submitChip,
  type InkCard,
  type InkPoint,
  type InkStroke,
} from "./ink.ts";
import {
  applyFlickDrag,
  applyPinch,
  interpolateAnchor,
  lensStrength,
  settleLevel,
  type Rect,
} from "./zoom.ts";

describe("zoom axis", () => {
  it("clamps pinch and drag to the axis", () => {
    expect(applyPinch(2, 4)).toBe(2);
    expect(applyPinch(0, 0.25)).toBe(0);
    expect(applyPinch(0, NaN)).toBe(0);
    expect(applyFlickDrag(0, -320)).toBe(1);
  });
  it("settles to nearest level, a flick moves exactly one level", () => {
    expect(settleLevel(0.4)).toBe("dock");
    expect(settleLevel(0.6)).toBe("thread");
    expect(settleLevel(0.3, -900)).toBe("thread");
    expect(settleLevel(1, -900)).toBe("canvas");
    expect(settleLevel(1.2, 900)).toBe("thread");
    expect(settleLevel(2, -900)).toBe("canvas");
    expect(settleLevel(0, 900)).toBe("dock");
  });
  it("anchor rect is exact at every level and continuous between them", () => {
    const r = (x: number, w: number): Rect => ({ x, y: x, width: w, height: w });
    const rects = { dock: r(0, 100), thread: r(10, 200), canvas: r(30, 400) };
    expect(interpolateAnchor(rects, 0)).toEqual(rects.dock);
    expect(interpolateAnchor(rects, 1)).toEqual(rects.thread);
    expect(interpolateAnchor(rects, 2)).toEqual(rects.canvas);
    expect(interpolateAnchor(rects, 0.5).width).toBe(150);
    expect(interpolateAnchor(rects, 1.5).width).toBe(300);
    let prev = interpolateAnchor(rects, 0).width;
    for (let z = 0.05; z <= 2; z += 0.05) {
      const w = interpolateAnchor(rects, z).width;
      expect(Math.abs(w - prev)).toBeLessThan(15);
      prev = w;
    }
  });
  it("lens is exactly 0 at rest and monotonic up to max", () => {
    expect(lensStrength(0)).toBe(0);
    expect(lensStrength(40)).toBe(0);
    expect(lensStrength(-30)).toBe(0);
    expect(lensStrength(NaN)).toBe(0);
    expect(lensStrength(100)).toBeGreaterThan(0);
    expect(lensStrength(1200)).toBeGreaterThan(lensStrength(100));
    expect(lensStrength(99999)).toBe(1);
  });
});

const card = (id: string, x: number, y: number, kind = "metric"): DockableCard => ({
  id,
  threadId: `t-${id}`,
  kind,
  title: id,
  rect: { x, y, width: 100, height: 80 },
});

describe("orb docking", () => {
  const cards = [card("a", 0, 0), card("b", 120, 0)];
  it("docks on the card under the orb and targets its context", () => {
    const target = resolveDrop({ x: 150, y: 40 }, cards);
    expect(target?.id).toBe("b");
    const s = dock(FREE, target);
    expect(speechTarget(s, cards)).toEqual({
      cardId: "b",
      threadId: "t-b",
      kind: "metric",
      title: "b",
    });
  });
  it("drop on empty space leaves state unchanged; magnet picks nearest center", () => {
    expect(resolveDrop({ x: 500, y: 500 }, cards)).toBeNull();
    expect(dock(FREE, null)).toBe(FREE);
    expect(resolveDrop({ x: 105, y: 40 }, cards)?.id).toBe("a");
  });
  it("streams inline only to the docked card, bounded, and reconciles removed cards", () => {
    const s = dock(FREE, cards[0]!);
    let u = streamInline({}, FREE, "ignored");
    expect(u).toEqual({});
    for (let i = 0; i < 30; i++) u = streamInline(u, s, `u${i}`);
    expect(u["a"]).toHaveLength(MAX_INLINE_UPDATES);
    expect(u["a"]!.at(-1)).toBe("u29");
    expect(streamInline(u, s, "  ")).toBe(u);
    const r = reconcile(s, u, [cards[1]!]);
    expect(r.state).toEqual(FREE);
    expect(r.updates).toEqual({});
  });
});

const sample = (n: number, f: (t: number) => InkPoint): InkPoint[] =>
  Array.from({ length: n }, (_, i) => f(i / (n - 1)));
const pen = (points: InkPoint[]): InkStroke => ({ brush: "pen", points });
const approval: InkCard = {
  id: "ap",
  kind: "approval",
  title: "Deploy?",
  requestId: "r1",
  rect: { x: 0, y: 0, width: 300, height: 200 },
};
const metric: InkCard = {
  id: "m",
  kind: "metric",
  title: "CPU",
  rect: { x: 0, y: 300, width: 300, height: 200 },
};

describe("S-Pen ink", () => {
  const circle = pen(
    sample(40, (t) => ({
      x: 150 + 80 * Math.cos(t * 2 * Math.PI),
      y: 100 + 60 * Math.sin(t * 2 * Math.PI),
    })),
  );
  const check = pen(
    sample(20, (t) =>
      t < 0.3
        ? { x: 100 + t * 100, y: 80 + t * 130 }
        : { x: 130 + (t - 0.3) * 250, y: 119 - (t - 0.3) * 160 },
    ),
  );
  const line = sample(20, (t) => ({ x: 20 + t * 200, y: 100 + Math.sin(t * 9) * 2 }));

  it("classifies circle, checkmark, highlight and declare", () => {
    expect(classifyStroke(circle)).toBe("circle");
    expect(classifyStroke(check)).toBe("gate");
    expect(classifyStroke({ brush: "highlighter", points: line })).toBe("highlight");
    expect(classifyStroke(pen(line))).toBe("declare");
    expect(classifyStroke(pen([{ x: 0, y: 0 }]))).toBe("unknown");
    expect(classifyStroke(pen(sample(20, (t) => ({ x: t * 200, y: t * 200 }))))).toBe("unknown");
  });
  it("circle on a card makes a typed prompt chip that needs text", () => {
    const action = resolveInk(circle, [approval, metric]);
    expect(action).toMatchObject({
      type: "prompt-chip",
      gesture: "circle",
      cardId: "ap",
      status: "awaiting-text",
    });
    if (action.type !== "prompt-chip") throw new Error("expected chip");
    expect(submitChip(action, "   ")).toBeNull();
    expect(submitChip(action, " why is this slow ")).toBe("[circle on ap] why is this slow");
  });
  it("checkmark approves only an approval card with a request id", () => {
    expect(resolveInk(check, [approval])).toEqual({ type: "gate", cardId: "ap", requestId: "r1" });
    expect(resolveInk(check, [{ ...metric, rect: approval.rect }]).type).toBe("none");
    expect(resolveInk(check, [{ ...approval, requestId: undefined }]).type).toBe("none");
    expect(resolveInk(check, [metric]).type).toBe("none");
  });
});
