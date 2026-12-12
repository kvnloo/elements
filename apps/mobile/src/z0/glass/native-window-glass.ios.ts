import { requireOptionalNativeModule } from "expo";
import * as SecureStore from "expo-secure-store";

import type { WindowGlassState } from "./native-window-glass";

export type { WindowGlassState } from "./native-window-glass";

interface T3WindowGlassIosModule {
  setGlass(enabled: boolean, blurDp: number): Promise<WindowGlassState>;
  state(): Promise<WindowGlassState>;
  readDesktopColors(): string | null;
  saveDesktopColors(json: string): boolean;
  extractWallpaperColors(): Promise<string | null>;
  extractColorsFromImageUri(uri: string): Promise<string | null>;
  clearDesktopColors(): void;
  readBackdropPhotoUri(): string | null;
  clearBackdropPhotoUri(): void;
  addListener(
    event: "onDesktopColorsChange" | "onBackdropPhotoChange",
    listener: (event: { readonly colors?: string; readonly uri?: string }) => void,
  ): { remove(): void };
}

const NativeWindowGlass = requireOptionalNativeModule<T3WindowGlassIosModule>("T3WindowGlass");
const COLORS_FALLBACK_KEY = "z0.desktop.colors.v1";
const BACKDROP_FALLBACK_KEY = "z0.backdrop.photo.v1";

let cachedColorsJson: string | null | undefined;
let cachedBackdropUri: string | null | undefined;
const colorListeners = new Set<(json: string) => void>();
const photoListeners = new Set<(uri: string | null) => void>();

function readSecureItemSafe(key: string): string | null {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
}

function writeSecureItemSafe(key: string, value: string): void {
  try {
    SecureStore.setItem(key, value);
  } catch {}
}

function deleteSecureItemSafe(key: string): void {
  try {
    void SecureStore.deleteItemAsync(key).catch(() => undefined);
  } catch {}
}

function notifyColorListeners(json: string): void {
  for (const listener of colorListeners) listener(json);
}

function notifyPhotoListeners(uri: string | null): void {
  for (const listener of photoListeners) listener(uri);
}

export const isWindowGlassAvailable = true;
export const isSystemWallpaperSupported = false;

export async function setWindowGlass(enabled: boolean, blurDp: number): Promise<WindowGlassState> {
  if (NativeWindowGlass) {
    try {
      return await NativeWindowGlass.setGlass(enabled, blurDp);
    } catch {}
  }
  return { blurSupported: true, showsWallpaper: false };
}

export async function readWindowGlassState(): Promise<WindowGlassState> {
  if (NativeWindowGlass) {
    try {
      return await NativeWindowGlass.state();
    } catch {}
  }
  return { blurSupported: true, showsWallpaper: false };
}

export function readDesktopColorsJson(): string | null {
  const nativeValue = NativeWindowGlass?.readDesktopColors();
  if (nativeValue) {
    cachedColorsJson = nativeValue;
    return nativeValue;
  }
  if (cachedColorsJson !== undefined) return cachedColorsJson;
  cachedColorsJson = readSecureItemSafe(COLORS_FALLBACK_KEY);
  return cachedColorsJson;
}

export function readThermalHeadroom(): number {
  return Number.NaN;
}

export function setMotionRefresh(_moving: boolean): void {}

export function saveDesktopColors(json: string): boolean {
  cachedColorsJson = json;
  writeSecureItemSafe(COLORS_FALLBACK_KEY, json);
  const nativeSaved = NativeWindowGlass?.saveDesktopColors(json);
  notifyColorListeners(json);
  return nativeSaved ?? true;
}

export async function extractWallpaperColors(): Promise<string | null> {
  return null;
}

/** iOS sandboxes the system wallpaper: there is never a sample to read. */
export async function peekWallpaperColors(): Promise<string | null> {
  return null;
}

/** iOS never emits wallpaper-colour events; the no-op keeps shared callers platform-safe. */
export function subscribeWallpaperColors(_listener: (json: string | null) => void): () => void {
  return () => {};
}

export async function extractColorsFromImageUri(uri: string): Promise<string | null> {
  if (NativeWindowGlass) {
    try {
      const json = await NativeWindowGlass.extractColorsFromImageUri(uri);
      const photoUri = NativeWindowGlass.readBackdropPhotoUri() ?? uri;
      cachedBackdropUri = photoUri;
      writeSecureItemSafe(BACKDROP_FALLBACK_KEY, photoUri);
      notifyPhotoListeners(photoUri);
      if (json) {
        cachedColorsJson = json;
        writeSecureItemSafe(COLORS_FALLBACK_KEY, json);
        notifyColorListeners(json);
      }
      return json;
    } catch {
      return null;
    }
  }
  cachedBackdropUri = uri;
  writeSecureItemSafe(BACKDROP_FALLBACK_KEY, uri);
  notifyPhotoListeners(uri);
  return null;
}

export function clearDesktopColors(): void {
  cachedColorsJson = null;
  deleteSecureItemSafe(COLORS_FALLBACK_KEY);
  NativeWindowGlass?.clearDesktopColors();
  notifyColorListeners("");
}

export function readBackdropPhotoUri(): string | null {
  const nativeUri = NativeWindowGlass?.readBackdropPhotoUri();
  if (nativeUri) {
    cachedBackdropUri = nativeUri;
    return nativeUri;
  }
  if (cachedBackdropUri !== undefined) return cachedBackdropUri;
  cachedBackdropUri = readSecureItemSafe(BACKDROP_FALLBACK_KEY);
  return cachedBackdropUri;
}

export function clearBackdropPhotoUri(): void {
  cachedBackdropUri = null;
  deleteSecureItemSafe(BACKDROP_FALLBACK_KEY);
  NativeWindowGlass?.clearBackdropPhotoUri();
  notifyPhotoListeners(null);
}

export function subscribeDesktopColors(listener: (json: string) => void): () => void {
  colorListeners.add(listener);
  const subscription = NativeWindowGlass?.addListener("onDesktopColorsChange", (event) => {
    if (typeof event.colors === "string") {
      cachedColorsJson = event.colors.length > 0 ? event.colors : null;
      listener(event.colors);
    }
  });
  return () => {
    colorListeners.delete(listener);
    subscription?.remove();
  };
}

export function subscribeBackdropPhotoUri(listener: (uri: string | null) => void): () => void {
  photoListeners.add(listener);
  const subscription = NativeWindowGlass?.addListener("onBackdropPhotoChange", (event) => {
    const uri = event.uri && event.uri.length > 0 ? event.uri : null;
    cachedBackdropUri = uri;
    listener(uri);
  });
  return () => {
    photoListeners.delete(listener);
    subscription?.remove();
  };
}

export function consumeWindowGlassRestorePath(): string | null {
  return null;
}
