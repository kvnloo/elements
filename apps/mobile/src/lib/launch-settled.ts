import { useSyncExternalStore } from "react";

/**
 * Whether the launch splash is gone and Home has had its first frame. Work the first frame does
 * not need waits for it, so it does not compete with the first commit on the JS thread.
 */
let settled = false;
const listeners = new Set<() => void>();

export function markLaunchSettled(): void {
  if (settled) return;
  settled = true;
  for (const listener of listeners) listener();
  listeners.clear();
}

/** Runs `run` once the launch has settled, or now if it already has. Returns a cancel. */
export function whenLaunchSettled(run: () => void): () => void {
  if (settled) {
    run();
    return () => undefined;
  }
  const listener = () => run();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLaunchSettled(): boolean {
  return useSyncExternalStore(
    (onChange) => whenLaunchSettled(onChange),
    () => settled,
  );
}
