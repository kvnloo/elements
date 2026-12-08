import * as Font from "expo-font";
import { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";

import type { AppCardFont } from "@t3tools/z0-openui/app-card-themes";

import { APP_CARD_FONT_ASSETS, type AppCardWeight } from "./openUiCardFontAssets";

// Android registers every expo-font file in MainApplication.onCreate, so the 7.6 MB of app-card
// faces load here on first card instead. iOS embeds them in Info.plist and resolves them lazily.
const SYSTEM_FAMILY = "sans-serif";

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
  const faces = APP_CARD_FONT_ASSETS[font];
  const request = Font.loadAsync({
    [faces.regular.family]: faces.regular.source,
    [faces.medium.family]: faces.medium.source,
    [faces.bold.family]: faces.bold.source,
  })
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

/** Family for one weight: the card's own face once loaded, the system face until then. */
export function useOpenUiCardFontFamily(font: AppCardFont, weight: AppCardWeight): string {
  const ready = useSyncExternalStore(
    subscribe,
    () => isOpenUiCardFontReady(font),
    () => true,
  );
  useEffect(() => {
    void loadOpenUiCardFont(font);
  }, [font]);
  return ready ? APP_CARD_FONT_ASSETS[font][weight].family : SYSTEM_FAMILY;
}

export function resetOpenUiCardFontsForTest() {
  loaded.clear();
  pending.clear();
  listeners.clear();
}
