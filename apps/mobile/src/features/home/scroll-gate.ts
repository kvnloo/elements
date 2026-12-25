export interface ScrollGate {
  readonly isEnabled: () => boolean;
  readonly setActive: (active: boolean) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * The gate lives outside React state: flipping it at scroll start/settle must not re-render the
 * list screen. Only non-dormant rows subscribe, and only they re-render on a flip.
 */
export function createScrollGate(): ScrollGate {
  let active = false;
  const listeners = new Set<() => void>();
  return {
    isEnabled: () => !active,
    setActive: (next) => {
      if (active === next) return;
      active = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
