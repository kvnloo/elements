import { describe, expect, it } from "vite-plus/test";

import {
  resolveDismissTargetX,
  resolveRightFullSwipeThreshold,
  resolveSwipeReleaseAction,
} from "./thread-swipe-logic";

describe("thread-swipe-logic", () => {
  it("computes a thumb-reachable rightward settle threshold with minimum floor", () => {
    expect(resolveRightFullSwipeThreshold(58, 380)).toBeCloseTo(159.6);
    expect(resolveRightFullSwipeThreshold(58, 180)).toBe(102);
  });

  it("commits rightward settle when translation reaches rightFullSwipeThreshold", () => {
    expect(
      resolveSwipeReleaseAction({
        translation: 160,
        canceled: false,
        leftFullSwipeEnabled: true,
        leftFullSwipeThreshold: 220,
        rightFullSwipeEnabled: true,
        rightFullSwipeThreshold: 159.6,
      }),
    ).toBe("right-full");

    expect(
      resolveSwipeReleaseAction({
        translation: 120,
        canceled: false,
        leftFullSwipeEnabled: true,
        leftFullSwipeThreshold: 220,
        rightFullSwipeEnabled: true,
        rightFullSwipeThreshold: 159.6,
      }),
    ).toBe("none");
  });

  it("commits leftward full swipe when translation reaches -leftFullSwipeThreshold", () => {
    expect(
      resolveSwipeReleaseAction({
        translation: -225,
        canceled: false,
        leftFullSwipeEnabled: true,
        leftFullSwipeThreshold: 220,
        rightFullSwipeEnabled: true,
        rightFullSwipeThreshold: 159.6,
      }),
    ).toBe("left-full");
  });

  it("ignores canceled or disabled swipe directions", () => {
    expect(
      resolveSwipeReleaseAction({
        translation: 200,
        canceled: true,
        leftFullSwipeEnabled: true,
        leftFullSwipeThreshold: 220,
        rightFullSwipeEnabled: true,
        rightFullSwipeThreshold: 150,
      }),
    ).toBe("none");

    expect(
      resolveSwipeReleaseAction({
        translation: 200,
        canceled: false,
        leftFullSwipeEnabled: true,
        leftFullSwipeThreshold: 220,
        rightFullSwipeEnabled: false,
        rightFullSwipeThreshold: 150,
      }),
    ).toBe("none");
  });

  it("flings dismissed rows off in the direction of the swipe, defaulting left from rest", () => {
    expect(resolveDismissTargetX(180, 380)).toBe(380);
    expect(resolveDismissTargetX(420, 380)).toBe(420);
    expect(resolveDismissTargetX(-180, 380)).toBe(-380);
    expect(resolveDismissTargetX(0, 380)).toBe(-380);
  });
});
