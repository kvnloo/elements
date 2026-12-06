import { describe, expect, it } from "vite-plus/test";

import {
  PAGER_ACTIVE_PX,
  PAGER_FAIL_RIGHT_PX,
  clampPage,
  criticalProgress,
  dragProgress,
  failRightOffset,
  navDuration,
  navProgress,
  pageDuration,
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

  it("scales settle duration within Dash 140..180ms budget and matches velocity", () => {
    expect(pageDuration(1)).toBe(140);
    expect(pageDuration(4)).toBe(180);
    expect(settleDuration(1, false)).toBe(140);
    expect(settleDuration(4, false)).toBe(180);
    expect(settleDuration(2, true)).toBe(0);

    // Fast release toward target shortens duration, clamped at 80ms floor.
    expect(navDuration(0.5, 5)).toBe(100);
    expect(navDuration(0.5, 20)).toBe(80);
    // Opposing velocity keeps full base duration.
    expect(navDuration(0.5, -5)).toBe(140);
    expect(navDuration(0.5, 5, true)).toBe(0);
  });

  it("uses monotone non-overshooting Hermite and critical spring curves", () => {
    expect(criticalProgress(0)).toBe(0);
    expect(criticalProgress(1)).toBe(1);
    expect(navProgress(0, 1, 2, 140)).toBe(0);
    expect(navProgress(1, 1, 2, 140)).toBe(1);

    let prevCrit = -1;
    let prevHerm = -1;
    for (let i = 0; i <= 20; i += 1) {
      const t = i / 20;
      const c = criticalProgress(t);
      const h = navProgress(t, 0.5, 8, 120);
      expect(c).toBeGreaterThanOrEqual(prevCrit);
      expect(c).toBeLessThanOrEqual(1);
      expect(h).toBeGreaterThanOrEqual(prevHerm);
      expect(h).toBeLessThanOrEqual(1);
      prevCrit = c;
      prevHerm = h;
    }
  });
});
