import { describe, expect, it } from "vite-plus/test";

import {
  createHapticArbiter,
  HAPTIC_VOCABULARY,
  hapticSpanMs,
  resolveHapticKind,
} from "./hapticVocabulary.ts";

describe("haptic vocabulary", () => {
  it("keeps every composition inside the S25 limit of 10 primitives with valid scales", () => {
    for (const descriptor of Object.values(HAPTIC_VOCABULARY)) {
      expect(descriptor.composition.length).toBeGreaterThan(0);
      expect(descriptor.composition.length).toBeLessThanOrEqual(10);
      for (const item of descriptor.composition) {
        expect(item.scale).toBeGreaterThanOrEqual(0.05);
        expect(item.scale).toBeLessThanOrEqual(1);
      }
    }
  });

  it("makes error the only triple and keep/release mirror rhythms", () => {
    expect(HAPTIC_VOCABULARY.error.composition).toHaveLength(3);
    const others = Object.values(HAPTIC_VOCABULARY).filter((item) => item.kind !== "error");
    expect(others.every((item) => item.composition.length <= 2)).toBe(true);
    expect(HAPTIC_VOCABULARY.keep.composition[1]?.delayMs).toBe(
      HAPTIC_VOCABULARY.release.composition[1]?.delayMs,
    );
  });

  it("maps legacy names onto the vocabulary", () => {
    expect(resolveHapticKind("detent")).toBe("touch");
    expect(resolveHapticKind("confirm")).toBe("keep");
    expect(resolveHapticKind("softError")).toBe("error");
    expect(resolveHapticKind("press")).toBe("press");
    expect(resolveHapticKind("nope")).toBe("touch");
  });
});

describe("haptic arbiter", () => {
  it("drops a touch while a keep is still playing", () => {
    const arbiter = createHapticArbiter();
    expect(arbiter.admit("keep", 0)).toBe(true);
    expect(arbiter.admit("touch", 30)).toBe(false);
  });

  it("lets a stronger word interrupt a weaker one", () => {
    const arbiter = createHapticArbiter();
    expect(arbiter.admit("land", 0)).toBe(true);
    expect(arbiter.admit("press", 5)).toBe(true);
    expect(arbiter.admit("land", 10)).toBe(false);
  });

  it("drops an equal-rank repeat inside its span and admits it after", () => {
    const arbiter = createHapticArbiter();
    expect(arbiter.admit("touch", 0)).toBe(true);
    expect(arbiter.admit("touch", 5)).toBe(false);
    expect(arbiter.admit("touch", hapticSpanMs(HAPTIC_VOCABULARY.touch) + 1)).toBe(true);
  });
});
