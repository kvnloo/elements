import { describe, expect, it } from "vite-plus/test";

import {
  arbitrateCardSwipe,
  commitAction,
  detentCrossing,
  detentForOffset,
} from "./swipeDetents.ts";
import { nextTier, wantsHighRefresh } from "./thermalGlass.ts";

describe("swipe detents", () => {
  it("small swipe snoozes, longer swipe settles, tiny swipe cancels", () => {
    expect(detentForOffset(40)).toBe("none");
    expect(detentForOffset(100)).toBe("snooze");
    expect(detentForOffset(200)).toBe("settle");
    expect(commitAction(detentForOffset(40))).toBe("cancel");
    expect(commitAction(detentForOffset(100))).toBe("snooze");
    expect(commitAction(detentForOffset(200))).toBe("settle");
  });
  it("ticks once per crossing, both directions", () => {
    expect(detentCrossing("none", "snooze")).toBe("snooze");
    expect(detentCrossing("snooze", "snooze")).toBeNull();
    expect(detentCrossing("settle", "snooze")).toBe("snooze");
  });
  it("yields leftward, vertical and back-edge drags; claims rightward horizontal", () => {
    expect(arbitrateCardSwipe({ x: 200 }, { dx: 30, dy: 4 })).toBe("claim");
    expect(arbitrateCardSwipe({ x: 200 }, { dx: -30, dy: 4 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 200 }, { dx: 8, dy: 40 })).toBe("yield");
    expect(arbitrateCardSwipe({ x: 4 }, { dx: 30, dy: 0 })).toBe("yield");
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
