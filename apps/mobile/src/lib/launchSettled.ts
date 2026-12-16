import { useSyncExternalStore } from "react";

/** Runs `run` one frame and one macrotask from now; the returned function cancels it. */
export function scheduleAfterNextFrame(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(run, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/**
 * Whether the first frame has latched. Work that is not part of the first paint waits for it, so
 * its module evaluation and effects run after the launch splash is gone. Final once set.
 */
export function createLaunchSettled(schedule: (run: () => void) => () => void) {
  let settled = false;
  let scheduled = false;
  const listeners = new Set<() => void>();
  return {
    isSettled: () => settled,
    /** The first frame has latched. Repeat calls are no-ops. */
    mark: () => {
      if (scheduled) return;
      scheduled = true;
      schedule(() => {
        settled = true;
        for (const listener of listeners) listener();
      });
    },
    subscribe: (onChange: () => void) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

const launchSettled = createLaunchSettled(scheduleAfterNextFrame);

export const markLaunchSettled = launchSettled.mark;
export const isLaunchSettled = launchSettled.isSettled;

export function useLaunchSettled(): boolean {
  return useSyncExternalStore(launchSettled.subscribe, launchSettled.isSettled);
}
