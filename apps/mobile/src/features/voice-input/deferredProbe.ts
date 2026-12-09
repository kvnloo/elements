/**
 * Runs `probe` once, after first paint rather than during it. The ML Kit GenAI speech class load
 * and the GMS dynamite dex open otherwise compete for CPU with the first latch on cold start.
 * `now()` starts the probe immediately (a user tap while the availability is still "checking"),
 * and shares the same promise as the deferred start.
 */
export interface DeferredProbe<T> {
  /** Schedules the probe past first paint (idempotent) and returns its shared promise. */
  readonly deferred: () => Promise<T>;
  /** Starts the probe immediately if it has not started (idempotent) and returns its promise. */
  readonly now: () => Promise<T>;
  readonly hasStarted: () => boolean;
}

export function createDeferredProbe<T>(
  probe: () => Promise<T>,
  scheduleAfterFirstPaint: (run: () => void) => void,
): DeferredProbe<T> {
  let promise: Promise<T> | null = null;
  let start: (() => void) | null = null;

  const ensure = (): Promise<T> => {
    promise ??= new Promise<T>((resolve, reject) => {
      start = () => {
        start = null;
        probe().then(resolve, reject);
      };
    });
    return promise;
  };

  return {
    deferred: () => {
      const result = ensure();
      if (start !== null) scheduleAfterFirstPaint(() => start?.());
      return result;
    },
    now: () => {
      const result = ensure();
      start?.();
      return result;
    },
    hasStarted: () => promise !== null && start === null,
  };
}

/** Two frames (first paint committed) plus a short settle, without holding the JS thread. */
export function scheduleAfterFirstPaint(run: () => void, settleMs = 250): void {
  const raf: (cb: () => void) => unknown =
    typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb) => setTimeout(cb, 0);
  raf(() => raf(() => setTimeout(run, settleMs)));
}
