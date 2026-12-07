import { createStore, type Store } from "./store";

interface SecureStoreModule {
  getItem?: (key: string) => string | null;
  setItemAsync?: (key: string, value: string) => Promise<void>;
}

function secureStore(): SecureStoreModule | null {
  try {
    // Dynamic require keeps Vitest runnable without the native Expo runtime.
    return require("expo-secure-store") as SecureStoreModule;
  } catch {
    return null;
  }
}

/** An external store hydrated from and written through to SecureStore (best effort). */
export function createPersistedStore<T>(
  key: string,
  fallback: T,
  parse: (raw: string) => T | null,
  serialize: (value: T) => string,
): Store<T> & { readonly persist: (next: T) => void } {
  let initial = fallback;
  try {
    const raw = secureStore()?.getItem?.(key);
    const parsed = raw ? parse(raw) : null;
    if (parsed !== null) initial = parsed;
  } catch {
    /* keep fallback */
  }
  const store = createStore<T>(initial);
  return {
    ...store,
    persist(next) {
      store.set(next);
      try {
        void secureStore()
          ?.setItemAsync?.(key, serialize(next))
          ?.catch(() => undefined);
      } catch {
        /* best effort */
      }
    },
  };
}
