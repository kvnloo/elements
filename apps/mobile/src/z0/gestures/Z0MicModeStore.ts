import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";

import { createStore } from "../store";
import { parseZ0ComposerMicMode, type Z0ComposerMicMode } from "./micButtonLogic";

const MIC_MODE_KEY = "t3code.z0.micMode.v1";

/** Reads the remembered mode synchronously so the first render is already final (no async flip). */
function readPersistedMicModeSync(): Z0ComposerMicMode {
  try {
    return parseZ0ComposerMicMode(SecureStore.getItem(MIC_MODE_KEY));
  } catch {
    return "dictate";
  }
}

const initialMicMode = readPersistedMicModeSync();
const micModeStore = createStore<Z0ComposerMicMode>(initialMicMode);
let micHydrated = false;

async function hydrateMicMode(): Promise<void> {
  if (micHydrated) return;
  micHydrated = true;
  try {
    const raw = await SecureStore.getItemAsync(MIC_MODE_KEY);
    if (raw) micModeStore.set(parseZ0ComposerMicMode(raw));
  } catch {
    /* Non-fatal: defaults to dictate until changed. */
  }
}

/** Test seam: the mode the store started with before any async hydrate. */
export function readInitialZ0ComposerMicMode(): Z0ComposerMicMode {
  return initialMicMode;
}

export function setZ0ComposerMicMode(mode: Z0ComposerMicMode): void {
  const normalized = parseZ0ComposerMicMode(mode);
  micModeStore.set(normalized);
  void SecureStore.setItemAsync(MIC_MODE_KEY, normalized).catch(() => {});
}

export function useZ0ComposerMicMode(): readonly [
  Z0ComposerMicMode,
  (mode: Z0ComposerMicMode) => void,
] {
  const mode = micModeStore.useStore((value) => value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads remembered composer mic mode once on mount.
  useEffect(() => {
    void hydrateMicMode();
  }, []);
  return [mode, setZ0ComposerMicMode];
}
