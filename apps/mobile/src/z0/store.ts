import { useSyncExternalStore } from "react";

export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: () => void): () => void;
  /** Named `useStore` so React Compiler treats it as a hook; a bare `use` is memoized away and the hook count changes between renders. */
  useStore<U>(selector: (state: T) => U): U;
}

/** Minimal external store (port of Dash's createStore, without the memoized selectors). */
export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const get = () => state;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    get,
    subscribe,
    set(next) {
      const value = typeof next === "function" ? (next as (prev: T) => T)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      for (const listener of listeners) listener();
    },
    useStore: (selector) =>
      useSyncExternalStore(
        subscribe,
        () => selector(state),
        () => selector(state),
      ),
  };
}
