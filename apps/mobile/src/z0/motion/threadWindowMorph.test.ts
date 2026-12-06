import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  MORPH_FADE_MS,
  MORPH_FALLBACK_SCALE_FROM,
  MORPH_SCALE_FROM,
  MORPH_SETTLE_MS,
  consumeThreadMorphOrigin,
  morphDuration,
  morphFrame,
  morphFrom,
  recordThreadMorphOrigin,
  resetThreadMorphOrigin,
  rowPressOrigin,
} from "./threadWindowMorph";

describe("threadWindowMorph", () => {
  afterEach(() => {
    resetThreadMorphOrigin();
  });

  it("computes bounded vertical offset and scale from the tapped row origin", () => {
    expect(morphFrom(undefined, 800)).toEqual({
      translateY: 0,
      scale: MORPH_FALLBACK_SCALE_FROM,
    });

    // Centered row has near-zero travel.
    expect(morphFrom({ y: 362, height: 76 }, 800)).toEqual({
      translateY: 0,
      scale: MORPH_SCALE_FROM,
    });

    // Bottom composer origin stays clamped within half the viewport.
    expect(morphFrom({ y: 1200, height: 80 }, 800)).toEqual({
      translateY: 400,
      scale: MORPH_SCALE_FROM,
    });
  });

  it("interpolates transform + opacity normally and drops spatial motion under reduced motion", () => {
    const from = { translateY: 200, scale: 0.94 };
    expect(morphFrame(0, from, false)).toEqual({
      opacity: 0,
      transform: [{ translateY: 200 }, { scale: 0.94 }],
    });
    expect(morphFrame(1, from, false)).toEqual({
      opacity: 1,
      transform: [{ translateY: 0 }, { scale: 1 }],
    });

    // Reduced motion removes translateY and scale while preserving opacity fade.
    expect(morphFrame(0.5, from, true)).toEqual({
      opacity: 0.5,
      transform: [{ translateY: 0 }, { scale: 1 }],
    });
  });

  it("scales morph duration between fade (120ms) and settle (180ms)", () => {
    expect(morphDuration(0, 800)).toBe(MORPH_FADE_MS);
    expect(morphDuration(400, 800)).toBe(MORPH_SETTLE_MS);
    expect(morphDuration(200, 800)).toBeGreaterThan(MORPH_FADE_MS);
    expect(morphDuration(200, 800)).toBeLessThan(MORPH_SETTLE_MS);
  });

  it("extracts row press origin and expires stale recorded origins", () => {
    expect(rowPressOrigin({ pageY: 280, locationY: 20 }, 76)).toEqual({ y: 260, height: 76 });
    expect(rowPressOrigin(undefined, 76)).toBeUndefined();

    recordThreadMorphOrigin({ y: 260, height: 76 }, 1_000);
    expect(consumeThreadMorphOrigin(1_200)).toEqual({ y: 260, height: 76 });
    // Single-use consumption clears it.
    expect(consumeThreadMorphOrigin(1_201)).toBeUndefined();

    recordThreadMorphOrigin({ y: 100, height: 76 }, 1_000);
    expect(consumeThreadMorphOrigin(2_500)).toBeUndefined();
  });
});
