import { describe, expect, it } from "vite-plus/test";

import { createGlassPrewarmGuard } from "./glassPrewarm";

describe("createGlassPrewarmGuard", () => {
  it("lets exactly one caller mount the warm-up view", () => {
    const guard = createGlassPrewarmGuard();
    expect(guard.isSpent()).toBe(false);
    expect(guard.claim()).toBe(true);
    expect(guard.claim()).toBe(false);
    expect(guard.isSpent()).toBe(true);
  });

  it("keeps guards independent", () => {
    const first = createGlassPrewarmGuard();
    const second = createGlassPrewarmGuard();
    first.claim();
    expect(second.claim()).toBe(true);
  });
});
