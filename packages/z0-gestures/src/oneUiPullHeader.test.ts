import { describe, expect, it } from "vite-plus/test";

import {
  ONE_UI_COLLAPSE_SCROLL_DP,
  ONE_UI_EXPAND_THRESHOLD_DP,
  ONE_UI_MAX_EXPAND_DP,
  computeOneUiExpandHeight,
  resolveOneUiPullState,
  resolveOneUiScrollState,
} from "./oneUiPullHeader.ts";

describe("oneUiPullHeader", () => {
  it("expands on sufficient downward pull at top of list", () => {
    expect(
      resolveOneUiPullState({
        scrollY: 0,
        dragDownDeltaDp: ONE_UI_EXPAND_THRESHOLD_DP,
        currentlyExpanded: false,
      }),
    ).toBe(true);
  });

  it("ignores pull expansion when list is already scrolled down", () => {
    expect(
      resolveOneUiPullState({
        scrollY: 64,
        dragDownDeltaDp: 90,
        currentlyExpanded: false,
      }),
    ).toBe(false);
  });

  it("collapses automatically once the user scrolls past the collapse threshold", () => {
    expect(
      resolveOneUiPullState({
        scrollY: ONE_UI_COLLAPSE_SCROLL_DP + 1,
        dragDownDeltaDp: 0,
        currentlyExpanded: true,
      }),
    ).toBe(false);
  });

  it("collapses on upward drag inside the expanded viewing area", () => {
    expect(
      resolveOneUiPullState({
        scrollY: 0,
        dragDownDeltaDp: -ONE_UI_COLLAPSE_SCROLL_DP,
        currentlyExpanded: true,
      }),
    ).toBe(false);
  });

  it("clamps spring height cleanly to 0..176dp", () => {
    expect(computeOneUiExpandHeight(-0.5)).toBe(0);
    expect(computeOneUiExpandHeight(0.5)).toBe(Math.round(ONE_UI_MAX_EXPAND_DP * 0.5));
    expect(computeOneUiExpandHeight(1.4)).toBe(ONE_UI_MAX_EXPAND_DP);
  });
});

describe("resolveOneUiScrollState (scroll-down auto-expand)", () => {
  const base = { prevOffsetY: 0, dragging: true, dragDownDeltaDp: 0, currentlyExpanded: false };

  it("expands when a drag scrolls down and arrives at the top", () => {
    expect(resolveOneUiScrollState({ ...base, offsetY: 0, prevOffsetY: 40 })).toBe(true);
  });

  it("expands when the user keeps pulling down while already at offset 0", () => {
    expect(
      resolveOneUiScrollState({ ...base, offsetY: 0, dragDownDeltaDp: ONE_UI_EXPAND_THRESHOLD_DP }),
    ).toBe(true);
  });

  it("does not expand on a short pull at the top or when not dragging", () => {
    expect(resolveOneUiScrollState({ ...base, offsetY: 0, dragDownDeltaDp: 10 })).toBe(false);
    expect(resolveOneUiScrollState({ ...base, offsetY: 0, prevOffsetY: 40, dragging: false })).toBe(
      false,
    );
  });

  it("collapses on scroll up past the threshold and keeps tap-toggled state otherwise", () => {
    expect(
      resolveOneUiScrollState({
        ...base,
        offsetY: ONE_UI_COLLAPSE_SCROLL_DP + 1,
        currentlyExpanded: true,
      }),
    ).toBe(false);
    expect(
      resolveOneUiScrollState({ ...base, offsetY: 2, dragging: false, currentlyExpanded: true }),
    ).toBe(true);
  });
});
