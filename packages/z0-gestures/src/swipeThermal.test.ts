import { describe, expect, it } from "vite-plus/test";

import {
  arbitrateCardSwipe,
  commitAction,
  detentHaptic,
  nextDetent,
  trackOffset,
  type SwipeDetent,
} from "./swipeDetents.ts";
import { nextTier, wantsHighRefresh } from "./thermalGlass.ts";

const drag = (offsets: ReadonlyArray<number>): SwipeDetent =>
  offsets.reduce<SwipeDetent>((detent, dx) => nextDetent(detent, dx), "none");

describe("swipe detents", () => {
  it("arms snooze at 64dp and settle at 176dp, tiny swipes cancel", () => {
    expect(drag([30])).toBe("none");
    expect(drag([63])).toBe("none");
    expect(drag([64])).toBe("snooze");
    expect(drag([100, 175])).toBe("snooze");
    expect(drag([176])).toBe("settle");
    expect(commitAction(drag([30]))).toBe("cancel");
    expect(commitAction(drag([100]))).toBe("snooze");
    expect(commitAction(drag([200]))).toBe("settle");
  });
  it("hysteresis: snooze holds until <40dp, settle drops to snooze below 148dp", () => {
    expect(drag([70, 50])).toBe("snooze");
    expect(drag([70, 39])).toBe("none");
    expect(drag([180, 150])).toBe("settle");
    expect(drag([180, 147])).toBe("snooze");
    expect(drag([180, 147, 100])).toBe("snooze");
    expect(drag([180, 147, 39])).toBe("none");
  });
  it("a fast fling short of settle commits snooze, never settle; slow short drag cancels", () => {
    expect(commitAction("none", 1200, 50)).toBe("snooze");
    expect(commitAction("snooze", 1200, 150)).toBe("snooze");
    expect(commitAction("none", 400, 50)).toBe("cancel");
    expect(commitAction("none", 1200, 2)).toBe("cancel");
  });
  it("tracks 1:1 to 176dp, then 0.35x resistance capped at 240dp", () => {
    expect(trackOffset(100)).toBe(100);
    expect(trackOffset(176)).toBe(176);
    expect(trackOffset(276)).toBeCloseTo(211, 5);
    expect(trackOffset(2000)).toBe(240);
    expect(trackOffset(-20)).toBe(0);
  });
  it("haptics: light on snooze, medium on settle, soft on any disarm", () => {
    expect(detentHaptic("none", "snooze")).toBe("light");
    expect(detentHaptic("snooze", "settle")).toBe("medium");
    expect(detentHaptic("settle", "snooze")).toBe("soft");
    expect(detentHaptic("snooze", "none")).toBe("soft");
    expect(detentHaptic("snooze", "snooze")).toBeNull();
  });
  it("yields leftward, vertical and back-edge (36dp) drags; claims rightward horizontal", () => {
    expect(arbitrateCardSwipe({ x: 200 }, { dx: 30, dy: 4 })).toBe("claim");
    expect(arbitrateCardSwipe({ x: 200 }, { dx: -30, dy: 4 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 200 }, { dx: 8, dy: 40 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 4 }, { dx: 30, dy: 0 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 35 }, { dx: 30, dy: 0 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 36 }, { dx: 30, dy: 0 })).toBe("claim");
    expect(arbitrateCardSwipe({ x: 200 }, { dx: 2, dy: 2 })).toBe("pending");
  });
});

describe("thermal glass tier", () => {
  it("steps down immediately and up only after calm samples", () => {
    let s = nextTier("prism", { headroom: 0.8, frameP99Ms: 5 }, 0);
    expect(s.tier).toBe("frost");
    s = nextTier("frost", { headroom: 0.97, frameP99Ms: 5 }, 0);
    expect(s.tier).toBe("smoke");
    let calm = 0;
    let tier = s.tier;
    for (let i = 0; i < 4; i += 1)
      ({ tier, calm } = nextTier(tier, { headroom: 0.2, frameP99Ms: 5 }, calm));
    expect(tier).toBe("smoke");
    ({ tier, calm } = nextTier(tier, { headroom: 0.2, frameP99Ms: 5 }, calm));
    expect(tier).toBe("frost");
  });
  it("frame p99 over budget forces frost; over hard gate forces smoke; unsupported headroom is calm", () => {
    expect(nextTier("prism", { headroom: Number.NaN, frameP99Ms: 9 }, 0).tier).toBe("frost");
    expect(nextTier("prism", { headroom: Number.NaN, frameP99Ms: 17 }, 0).tier).toBe("smoke");
    expect(nextTier("prism", { headroom: Number.NaN, frameP99Ms: 5 }, 0).tier).toBe("prism");
  });
  it("votes 120Hz only while moving and not smoke", () => {
    expect(wantsHighRefresh(true, "prism")).toBe(true);
    expect(wantsHighRefresh(false, "prism")).toBe(false);
    expect(wantsHighRefresh(true, "smoke")).toBe(false);
  });
});
