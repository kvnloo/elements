import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

import {
  keyboardDockStyle,
  pullHeaderPanelStyle,
  swipeReveal,
  swipeUnderlayContentStyle,
  swipeUnderlayShift,
  swipeUnderlayWindowStyle,
} from "./layoutFreeMotion";

const Z0_ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const LAYOUT_KEYS = [
  "width",
  "height",
  "paddingBottom",
  "paddingTop",
  "marginTop",
  "marginBottom",
  "top",
  "bottom",
  "left",
  "right",
] as const;
const ALLOWED_KEYS = new Set(["transform", "opacity"]);

function expectGpuOnly(style: Record<string, unknown>) {
  for (const key of Object.keys(style)) expect(ALLOWED_KEYS.has(key), key).toBe(true);
  for (const key of LAYOUT_KEYS) expect(style).not.toHaveProperty(key);
}

describe("swipe underlay (was animated width)", () => {
  it("reveals exactly the old width max(0, x - 6)", () => {
    expect(swipeReveal(0)).toBe(0);
    expect(swipeReveal(6)).toBe(0);
    expect(swipeReveal(70)).toBe(64);
  });

  it("slides a full-width underlay so its visible edge equals the old width", () => {
    const cardWidth = 400;
    for (const x of [0, 10, 64, 150]) {
      // right edge of underlay (inset 2 + underlay width + shift) == inset 2 + reveal
      const underlayWidth = cardWidth - 4;
      expect(2 + underlayWidth + swipeUnderlayShift(x, cardWidth, false)).toBe(2 + swipeReveal(x));
    }
  });

  it("mirrors for left-handed swipes", () => {
    expect(swipeUnderlayShift(80, 400, true)).toBe(-swipeUnderlayShift(80, 400, false));
  });

  it("window + content styles use only transform/opacity and cancel each other", () => {
    const win = swipeUnderlayWindowStyle(80, 400, false, 0.5);
    const content = swipeUnderlayContentStyle(80, 400, false);
    expectGpuOnly(win);
    expectGpuOnly(content);
    expect(win.opacity).toBe(0.5);
    expect(win.transform[0]!.translateX + content.transform[0]!.translateX).toBe(0);
  });

  it("never reveals a negative width before layout (cardWidth 0)", () => {
    expect(swipeUnderlayShift(10, 0, false)).toBe(4);
  });
});

describe("pull header (was animated height)", () => {
  it("slides the panel in from above with translateY only", () => {
    const closed = pullHeaderPanelStyle(0, 176, 0);
    const open = pullHeaderPanelStyle(1, 176, 1);
    expectGpuOnly(closed);
    expectGpuOnly(open);
    expect(closed.transform[0]!.translateY).toBe(-176);
    expect(open.transform[0]!.translateY).toBe(0);
    expect(pullHeaderPanelStyle(0.5, 176, 0.7).transform[0]!.translateY).toBe(-88);
  });
});

describe("keyboard dock (was animated paddingBottom)", () => {
  it("folds the vanishing pad into translateY and matches the old bottom edge", () => {
    const pad = 24;
    for (const [h, p] of [
      [0, 0],
      [-150, 0.5],
      [-300, 1],
    ] as const) {
      const style = keyboardDockStyle(h, p, pad);
      expectGpuOnly(style);
      // old: padding pad*(1-p) + translate h; new: static pad + translate h + pad*p
      const oldBottomInset = pad * (1 - p) - h;
      const newBottomInset = pad - style.transform[0]!.translateY;
      expect(newBottomInset).toBe(oldBottomInset);
    }
  });
});

function animatedStyleBodies(source: string): string[] {
  const bodies: string[] = [];
  for (const match of source.matchAll(/\buseAnimatedStyle\s*\(/g)) {
    let depth = 1;
    let i = (match.index ?? 0) + match[0].length;
    const start = i;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    bodies.push(source.slice(start, i - 1));
  }
  return bodies;
}

describe("A2 source guard on the four fixed components", () => {
  const files = [
    "swipe/ThreadCardSwipe.tsx",
    "motion/ReachabilityHeader.tsx",
    "composer/KeyboardDock.tsx",
  ];
  it.each(files)("%s animated styles contain no layout properties", (file) => {
    const source = NodeFS.readFileSync(NodePath.join(Z0_ROOT, file), "utf8");
    const bodies = animatedStyleBodies(source);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).not.toMatch(/\b(width|height|paddingBottom|paddingTop|margin\w*)\s*:/);
    }
  });

  it("NeedsYouHeroDock has no layout animation, only opacity enter/exit", () => {
    const source = NodeFS.readFileSync(
      NodePath.join(Z0_ROOT, "needs-you/NeedsYouHeroDock.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/layout=\{|LinearTransition/);
    expect(source).toMatch(/entering=\{FadeIn/);
    expect(source).toMatch(/exiting=\{FadeOut/);
  });
});
