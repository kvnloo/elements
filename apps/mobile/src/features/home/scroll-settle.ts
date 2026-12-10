/**
 * Trailing scroll-quiet detector: scroll events only stamp the clock, one timer is pending per
 * burst and re-arms for the remaining quiet time. The callback is passed per touch so it can read
 * refs without being captured during render.
 */
export interface ScrollSettleDeps {
  readonly quietMs: number;
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export function createScrollSettle(deps: ScrollSettleDeps) {
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as never));
  let lastEventAt = 0;
  let handle: unknown;
  let pending = false;
  let latest: (() => void) | undefined;

  const fire = () => {
    const remaining = lastEventAt + deps.quietMs - now();
    if (remaining > 0) {
      handle = setTimer(fire, remaining);
      return;
    }
    pending = false;
    handle = undefined;
    const settle = latest;
    latest = undefined;
    settle?.();
  };

  return {
    /** Call on every scroll event; allocates a timer only for the first event of a burst. */
    touch(onSettle: () => void) {
      lastEventAt = now();
      latest = onSettle;
      if (pending) return;
      pending = true;
      handle = setTimer(fire, deps.quietMs);
    },
    /** Drops any pending settle (unmount). */
    cancel() {
      if (pending) clearTimer(handle);
      pending = false;
      handle = undefined;
      latest = undefined;
    },
  };
}
