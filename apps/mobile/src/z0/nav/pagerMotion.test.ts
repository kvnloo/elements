import { describe, expect, it } from "vite-plus/test";

import {
  PAGER_ACTIVE_PX,
  PAGER_FAIL_RIGHT_PX,
  clampPage,
  dragProgress,
  failRightOffset,
  settleDuration,
  settleTarget,
} from "./pagerMotion";

describe("pagerMotion", () => {
  it("follows the finger 1:1 and never rubber-bands past either edge", () => {
    expect(dragProgress(1, -100, 200, 2)).toBeCloseTo(1.5);
    expect(dragProgress(0, 300, 200, 2)).toBe(0);
    expect(dragProgress(2, -300, 200, 2)).toBe(2);
    expect(clampPage(-0.2, 2)).toBe(0);
  });

  it("settles to the nearest page, projected by release velocity", () => {
    expect(settleTarget(0.4, 0, 200, 2)).toBe(0);
    expect(settleTarget(0.6, 0, 200, 2)).toBe(1);
    expect(settleTarget(0.4, -1500, 200, 2)).toBe(1);
    expect(settleTarget(1.6, 1500, 200, 2)).toBe(1);
    expect(settleTarget(0, 5000, 200, 2)).toBe(0);
    expect(settleTarget(2, -5000, 200, 2)).toBe(2);
  });

  it("fails rightward pans at page 0 before they can activate, and only there", () => {
    const hi = failRightOffset(0);
    expect(hi).toBe(PAGER_FAIL_RIGHT_PX);
    expect(hi).toBeLessThan(PAGER_ACTIVE_PX);
    expect(failRightOffset(0.5)).toBeGreaterThan(1e3);
    expect(failRightOffset(2)).toBeGreaterThan(1e3);
  });

  it("scales settle time with distance and skips it under reduced motion", () => {
    expect(settleDuration(1, false)).toBe(220);
    expect(settleDuration(4, false)).toBe(320);
    expect(settleDuration(2, true)).toBe(0);
  });
});
