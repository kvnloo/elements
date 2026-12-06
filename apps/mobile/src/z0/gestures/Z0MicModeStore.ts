/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";

import { createStore } from "../store";
import {
  parseZ0ComposerMicMode,
  type Z0ComposerMicMode,
} from "./micButtonLogic";

const MIC_MODE_KEY = "t3code.z0.micMode.v1";

const micModeStore = createStore<Z0ComposerMicMode>("dictate");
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
