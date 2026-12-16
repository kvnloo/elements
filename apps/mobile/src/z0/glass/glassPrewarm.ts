/**
 * One-shot guard for the post-latch glass shader pre-warm. Compiling the lens AGSL program and its
 * RenderEffect blur costs about 50 ms on the first draw. Paying it once while the app is idle keeps
 * it off the first swipe or touch. The guard is process-wide so the warm-up never repeats.
 */
export function createGlassPrewarmGuard() {
  let spent = false;
  return {
    /** True exactly once, for the first caller that may mount the warm-up view. */
    claim: () => {
      if (spent) return false;
      spent = true;
      return true;
    },
    isSpent: () => spent,
  };
}

/** Frames the warm-up view stays mounted: enough for one draw plus the render-thread compile. */
export const GLASS_PREWARM_FRAMES = 3;

/** Wait after the launch latch so the warm-up lands once Home's first interactions have settled. */
export const GLASS_PREWARM_IDLE_MS = 800;

/** Calls `done` after `count` animation frames. The returned function cancels it. */
export function afterFrames(
  count: number,
  done: () => void,
  frame: {
    readonly request: (cb: () => void) => number;
    readonly cancel: (handle: number) => void;
  } = { request: requestAnimationFrame, cancel: cancelAnimationFrame },
): () => void {
  let remaining = count;
  let handle = 0;
  const tick = () => {
    remaining -= 1;
    if (remaining <= 0) done();
    else handle = frame.request(tick);
  };
  handle = frame.request(tick);
  return () => frame.cancel(handle);
}

export const glassPrewarmGuard = createGlassPrewarmGuard();
