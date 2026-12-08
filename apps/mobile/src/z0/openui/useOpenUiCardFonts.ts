import * as Font from "expo-font";
import { useEffect, useSyncExternalStore } from "react";
import { Platform, type TextStyle } from "react-native";

import type { AppCardFont } from "@t3tools/z0-openui/app-card-themes";

import { APP_CARD_FAMILIES, type AppCardWeight } from "./openUiCardFonts";
import { APP_CARD_FONT_SOURCES } from "./openUiCardFontSources";

// Android registers every expo-font file in MainApplication.onCreate, so the 7.6 MB of app-card
// faces load here on first card instead. iOS embeds them in Info.plist and resolves them lazily.
const SYSTEM_FAMILY = "sans-serif";
const SYSTEM_WEIGHT: Record<AppCardWeight, TextStyle["fontWeight"]> = {
  regular: "400",
  medium: "500",
  bold: "700",
};

const loaded = new Set<AppCardFont>();
const pending = new Map<AppCardFont, Promise<void>>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function isOpenUiCardFontReady(font: AppCardFont): boolean {
  return Platform.OS !== "android" || loaded.has(font);
}

/** Registers one app's three weights once; a failed load keeps the system fallback and may retry. */
export function loadOpenUiCardFont(font: AppCardFont): Promise<void> {
  if (isOpenUiCardFontReady(font)) return Promise.resolve();
  const existing = pending.get(font);
  if (existing) return existing;
  const request = Font.loadAsync(
    Object.fromEntries(
      Object.values(APP_CARD_FAMILIES[font]).map((family) => [
        family,
        APP_CARD_FONT_SOURCES[family]!,
      ]),
    ),
  )
    .then(() => {
      loaded.add(font);
      emit();
    })
    .catch(() => undefined)
    .finally(() => pending.delete(font));
  pending.set(font, request);
  return request;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The card's own face once loaded; until then the system face, with fontWeight standing in for the weight. */
export function useOpenUiCardFontStyle(
  font: AppCardFont,
  weight: AppCardWeight,
): Pick<TextStyle, "fontFamily" | "fontWeight"> {
  const ready = useSyncExternalStore(
    subscribe,
    () => isOpenUiCardFontReady(font),
    () => true,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers faces with the native font registry once per app
  useEffect(() => {
    void loadOpenUiCardFont(font);
  }, [font]);
  return ready
    ? { fontFamily: APP_CARD_FAMILIES[font][weight] }
    : { fontFamily: SYSTEM_FAMILY, fontWeight: SYSTEM_WEIGHT[weight] };
}

export function resetOpenUiCardFontsForTest() {
  loaded.clear();
  pending.clear();
  listeners.clear();
}
