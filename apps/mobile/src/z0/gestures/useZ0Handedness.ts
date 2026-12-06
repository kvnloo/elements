/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import {
  flipThumbSide,
  parseHandedness,
  resolveHandedness,
  thumbLayout,
  type HandednessPreference,
  type ThumbLayout,
  type ThumbSide,
} from "@t3tools/z0-gestures/handedness";
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";
import { I18nManager } from "react-native";

import { createStore } from "../store";

const HANDEDNESS_KEY = "t3code.z0.handedness.v1";

const handednessStore = createStore<HandednessPreference>("right");
let hydrated = false;

async function hydrateHandedness(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  try {
    const raw = await SecureStore.getItemAsync(HANDEDNESS_KEY);
    if (raw) handednessStore.set(parseHandedness(raw));
  } catch {
    /* Non-fatal: keep default right-handed thumb preference. */
  }
}

export function setZ0Handedness(preference: HandednessPreference): void {
  const normalized = parseHandedness(preference);
  handednessStore.set(normalized);
  void SecureStore.setItemAsync(HANDEDNESS_KEY, normalized).catch(() => {});
}

export function toggleZ0ThumbSide(): void {
  const systemHint: ThumbSide = I18nManager.isRTL ? "left" : "right";
  const currentSide = resolveHandedness(handednessStore.get(), systemHint);
  setZ0Handedness(flipThumbSide(currentSide));
}

export function useZ0Handedness(): {
  readonly preference: HandednessPreference;
  readonly side: ThumbSide;
  readonly layout: ThumbLayout;
  readonly setPreference: (preference: HandednessPreference) => void;
  readonly toggleSide: () => void;
} {
  const preference = handednessStore.useStore((value) => value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates user's saved handedness preference once on mount.
  useEffect(() => {
    void hydrateHandedness();
  }, []);

  const systemHint: ThumbSide = I18nManager.isRTL ? "left" : "right";
  const side = resolveHandedness(preference, systemHint);
  const layout = thumbLayout(side);

  return {
    preference,
    side,
    layout,
    setPreference: setZ0Handedness,
    toggleSide: toggleZ0ThumbSide,
  };
}
