import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  CARD_SWIPE_ACTIVE_OFFSET_X,
  CARD_SWIPE_FAIL_OFFSET_X,
  cardSwipeClaims,
  resolveCardSwipeRelease,
} from "./cardSwipeDirection";
import { rowSwipeMode } from "./cardSwipeDirection";

const SCREEN = 384;
const CARD = 352;
/** Where each thumb typically lands on the card; the direction rules must not depend on it. */
const HANDS = [
  { hand: "right", startX: 120 },
  { hand: "left", startX: 60 },
] as const;

function ramp(to: number, steps = 12): number[] {
  return Array.from({ length: steps }, (_, i) => Math.round((to * (i + 1)) / steps));
}

function release(startX: number, to: number, velocityX = 0, canSnooze = true) {
  return resolveCardSwipeRelease({
    startX,
    path: ramp(to),
    velocityX,
    cardWidth: CARD,
    screenWidth: SCREEN,
    canSnooze,
  });
}

describe("card swipe is rightward in either hand", () => {
  it.each(HANDS)("$hand hand: short right drag snoozes", ({ startX }) => {
    expect(release(startX, 90)).toBe("snooze");
  });

  it.each(HANDS)("$hand hand: long right drag settles", ({ startX }) => {
    expect(release(startX, 200)).toBe("settle");
  });

  it.each(HANDS)("$hand hand: a tiny drag does nothing", ({ startX }) => {
    expect(release(startX, 8)).toBe("cancel");
  });

  it.each(HANDS)("$hand hand: short drag without snooze presets cancels", ({ startX }) => {
    expect(release(startX, 90, 0, false)).toBe("cancel");
    expect(release(startX, 200, 0, false)).toBe("settle");
  });

  it.each(HANDS)("$hand hand: a leftward drag never claims the card", ({ startX }) => {
    for (const to of [-12, -90, -200]) {
      expect(release(startX, to)).toBe("cancel");
      expect(release(startX, to, -2000)).toBe("cancel");
    }
  });

  it("the gesture offsets only activate rightward", () => {
    expect(CARD_SWIPE_ACTIVE_OFFSET_X[1]).toBeGreaterThan(0);
    expect(CARD_SWIPE_FAIL_OFFSET_X[0]).toBeLessThan(0);
    expect(cardSwipeClaims(-20)).toBe(false);
    expect(cardSwipeClaims(-10)).toBe(false);
    expect(cardSwipeClaims(10)).toBe(false);
    expect(cardSwipeClaims(14)).toBe(true);
    expect(cardSwipeClaims(120)).toBe(true);
  });

  it("ThreadCardSwipe no longer mirrors for the left hand", () => {
    const source = NodeFS.readFileSync(new URL("./ThreadCardSwipe.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/mirrorThumbOffset|useZ0Handedness|actionRowRightEdge/);
    expect(source).toContain("CARD_SWIPE_ACTIVE_OFFSET_X");
    expect(source).toContain("CARD_SWIPE_FAIL_OFFSET_X");
  });

  it("a settle commit plays the full-card success wash before handing off", () => {
    const source = NodeFS.readFileSync(new URL("./ThreadCardSwipe.tsx", import.meta.url), "utf8");
    expect(source).toContain('testID="thread-card-settle-wash"');
    expect(source).toMatch(/action === "settle"\) runOnJS\(showWash\)\(\)/);
    expect(source).toContain("text-adaptive-emerald-600-400");
  });

  it("hides the swipe underlay labels from accessibility trees", () => {
    const source = NodeFS.readFileSync(new URL("./ThreadCardSwipe.tsx", import.meta.url), "utf8");
    expect(source).toContain('importantForAccessibility="no-hide-descendants"');
    expect(source).toContain("accessibilityElementsHidden");
  });
});

describe("rowSwipeMode", () => {
  it("swipes outside the pager and on its first page", () => {
    expect(rowSwipeMode({ page: null, screenReader: false })).toBe("detents");
    expect(rowSwipeMode({ page: { onFirstPage: true }, screenReader: false })).toBe("detents");
  });

  it("falls back to the menu on later pager pages and under a screen reader", () => {
    expect(rowSwipeMode({ page: { onFirstPage: false }, screenReader: false })).toBe("menu-only");
    expect(rowSwipeMode({ page: null, screenReader: true })).toBe("menu-only");
    expect(rowSwipeMode({ page: { onFirstPage: true }, screenReader: true })).toBe("menu-only");
  });

  it("no longer depends on the Z0LIVE build flag", () => {
    const source = NodeFS.readFileSync(new URL("./swipeMode.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/Z0LIVE_ENABLED/);
  });
});

describe("swipe page context comes from the real host", () => {
  const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");

  it("the sidebar provides a first-page context to its rows", () => {
    const sidebar = read("../../features/threads/ThreadNavigationSidebar.tsx");
    expect(sidebar).toMatch(/SIDEBAR_SWIPE_PAGE = \{ onFirstPage: true \}/);
    expect(sidebar).toContain("<Z0SwipePageContext value={SIDEBAR_SWIPE_PAGE}>");
  });

  it("the workspace shell binds each page to its pager index", () => {
    const shell = read("../../features/layout/workspace/Z0WorkspaceShell.tsx");
    expect(shell).toContain(
      "<Z0SwipePageContext value={props.page === 0 ? FIRST_PAGE : LATER_PAGE}>",
    );
    expect(shell).toMatch(
      /<ShellPage key=\{tab\} active=\{tab === props.selected\} page=\{page\}>/,
    );
  });

  it("Home no longer hardcodes its page", () => {
    const home = read("../../features/home/HomeScreen.tsx");
    expect(home).not.toMatch(/HOME_SWIPE_PAGE|Z0SwipePageContext/);
  });
});
