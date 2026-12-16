import { describe, expect, it } from "vite-plus/test";

import { afterFrames, createGlassPrewarmGuard } from "./glassPrewarm";

function manualFrames() {
  const queue = new Map<number, () => void>();
  let next = 1;
  return {
    request: (cb: () => void) => {
      queue.set(next, cb);
      return next++;
    },
    cancel: (handle: number) => void queue.delete(handle),
    step: () => {
      const [handle, cb] = [...queue][0] ?? [];
      if (handle !== undefined) queue.delete(handle);
      cb?.();
    },
  };
}

describe("afterFrames", () => {
  it("fires done after exactly `count` frames", () => {
    const frames = manualFrames();
    let fired = 0;
    afterFrames(3, () => fired++, frames);
    frames.step();
    frames.step();
    expect(fired).toBe(0);
    frames.step();
    expect(fired).toBe(1);
    frames.step();
    expect(fired).toBe(1);
  });

  it("does not fire once cancelled", () => {
    const frames = manualFrames();
    let fired = 0;
    const cancel = afterFrames(2, () => fired++, frames);
    frames.step();
    cancel();
    frames.step();
    expect(fired).toBe(0);
  });
});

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
