import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

/**
 * Scroll gate: `blocked` is read inside gesture worklets, so flipping it re-renders nothing. React
 * consumers that must re-render on a flip (legacy ThreadSwipeable) use `subscribe`/`isBlocked`.
 */
export interface ScrollGate {
  readonly blocked: SharedValue<boolean>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly isBlocked: () => boolean;
  readonly set: (next: boolean) => void;
}

export function createScrollGate(blocked: SharedValue<boolean>): ScrollGate {
  let value = false;
  const listeners = new Set<() => void>();
  return {
    blocked,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    isBlocked: () => value,
    set(next) {
      if (value === next) return;
      value = next;
      blocked.set(next);
      for (const listener of listeners) listener();
    },
  };
}

export const subscribeNever = () => () => {};

/** Constant identity per list, so scroll start/end re-renders no row or gesture config. */
export const SwipeableScrollGateContext = createContext<ScrollGate | null>(null);
