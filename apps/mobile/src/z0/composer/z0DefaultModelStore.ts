import type { ModelSelection } from "@t3tools/contracts";

import { createStore } from "../store";

const STORAGE_KEY = "z0.defaultModelSelection.v1";

interface SecureStoreModule {
  getItem?: (key: string) => string | null;
  setItemAsync?: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
}

function readSecureStore(): SecureStoreModule | null {
  try {
    // Dynamic require preserves Vitest execution without native Expo runtime.
    return require("expo-secure-store") as SecureStoreModule;
  } catch {
    return null;
  }
}

function parseStoredSelection(raw: string | null | undefined): ModelSelection | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { provider?: unknown }).provider === "string" &&
      typeof (parsed as { model?: unknown }).model === "string"
    ) {
      return parsed as ModelSelection;
    }
    return null;
  } catch {
    return null;
  }
}

function loadInitialSelection(): ModelSelection | null {
  const store = readSecureStore();
  if (!store?.getItem) return null;
  try {
    return parseStoredSelection(store.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export const z0DefaultModelStore = createStore<ModelSelection | null>(loadInitialSelection());

export function useZ0DefaultModelSelection(): ModelSelection | null {
  return z0DefaultModelStore.useStore((state) => state);
}

export function setZ0DefaultModelSelection(next: ModelSelection | null): void {
  z0DefaultModelStore.set(next);
  const store = readSecureStore();
  if (!store) return;
  try {
    if (next === null) {
      void store.deleteItemAsync?.(STORAGE_KEY)?.catch(() => undefined);
    } else {
      void store.setItemAsync?.(STORAGE_KEY, JSON.stringify(next))?.catch(() => undefined);
    }
  } catch {
    // Best-effort persistence outside native SecureStore tests.
  }
}
