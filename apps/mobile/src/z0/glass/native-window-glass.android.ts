import { requireOptionalNativeModule } from "expo";

import type { WindowGlassState } from "./native-window-glass";

export type { WindowGlassState } from "./native-window-glass";

interface T3WindowGlassModule {
  setGlass(enabled: boolean, blurDp: number, restorePath: string | null): Promise<WindowGlassState>;
  consumeRestorePath(): string | null;
  readBackdropPhotoUri(): string | null;
  saveBackdropPhoto(uri: string): Promise<string | null>;
  clearBackdropPhotoUri(): void;
  state(): Promise<WindowGlassState>;
  readDesktopColors(): string | null;
  saveDesktopColors(json: string): boolean;
  extractWallpaperColors(): Promise<string | null>;
  peekWallpaperColors?(): Promise<string | null>;
  extractColorsFromImageUri(uri: string): Promise<string | null>;
  clearDesktopColors(): void;
  thermalHeadroom?(): number;
  setMotionRefresh?(moving: boolean): Promise<boolean>;
  addListener(
    event: "onDesktopColorsChange" | "onWallpaperColorsChange",
    listener: (event: { readonly colors: string }) => void,
  ): { remove(): void };
}

const NativeWindowGlass = requireOptionalNativeModule<T3WindowGlassModule>("T3WindowGlass");
const UNAVAILABLE: WindowGlassState = { blurSupported: false, showsWallpaper: false };

// Older dev clients lack the module; everything degrades to the opaque window.
export const isWindowGlassAvailable = NativeWindowGlass !== null;
export const isSystemWallpaperSupported = NativeWindowGlass !== null;

export async function setWindowGlass(
  enabled: boolean,
  blurDp: number,
  restorePath?: string,
): Promise<WindowGlassState> {
  return NativeWindowGlass
    ? NativeWindowGlass.setGlass(enabled, blurDp, restorePath ?? null)
    : UNAVAILABLE;
}

export async function readWindowGlassState(): Promise<WindowGlassState> {
  return NativeWindowGlass ? NativeWindowGlass.state() : UNAVAILABLE;
}

export function readDesktopColorsJson(): string | null {
  return NativeWindowGlass?.readDesktopColors() ?? null;
}

export function saveDesktopColors(json: string): boolean {
  return NativeWindowGlass?.saveDesktopColors(json) ?? false;
}

export async function extractWallpaperColors(): Promise<string | null> {
  return NativeWindowGlass ? NativeWindowGlass.extractWallpaperColors() : null;
}

/**
 * Current WallpaperColors without replacing the saved Desktop palette: palette fields when the seed
 * is usable, plus `isLiveWallpaper`, `wallpaperComponent`, `wallpaperStatus` and `wallpaperRaw`.
 */
export async function peekWallpaperColors(): Promise<string | null> {
  return (await NativeWindowGlass?.peekWallpaperColors?.()) ?? null;
}

/** Fires when the system wallpaper's colours change; null only from builds that predate the peek payload. */
export function subscribeWallpaperColors(listener: (json: string | null) => void): () => void {
  const subscription = NativeWindowGlass?.addListener("onWallpaperColorsChange", (event) =>
    listener(event.colors === "" ? null : event.colors),
  );
  return () => subscription?.remove();
}

export async function extractColorsFromImageUri(uri: string): Promise<string | null> {
  if (!NativeWindowGlass) return null;
  // Keep the picked frame: it is the only blurrable backdrop when the OS blocks live-wallpaper blur.
  await saveBackdropPhoto(uri).catch(() => false);
  return NativeWindowGlass.extractColorsFromImageUri(uri);
}

/** `PowerManager.getThermalHeadroom(10)`; NaN when unsupported. */
export function readThermalHeadroom(): number {
  return NativeWindowGlass?.thermalHeadroom?.() ?? Number.NaN;
}

/** Motion-only 120Hz vote; release at rest. */
export function setMotionRefresh(moving: boolean): void {
  void NativeWindowGlass?.setMotionRefresh?.(moving);
}

export function clearDesktopColors(): void {
  NativeWindowGlass?.clearDesktopColors();
}

const backdropListeners = new Set<() => void>();
let backdropPhotoUri: string | null | undefined;

function emitBackdropPhotoUri(uri: string | null): void {
  backdropPhotoUri = uri;
  for (const listener of backdropListeners) listener();
}

/** The wallpaper frame the user picked, copied into app storage so it outlives the picker cache. */
export function readBackdropPhotoUri(): string | null {
  backdropPhotoUri ??= NativeWindowGlass?.readBackdropPhotoUri() ?? null;
  return backdropPhotoUri;
}

export async function saveBackdropPhoto(uri: string): Promise<boolean> {
  const saved = (await NativeWindowGlass?.saveBackdropPhoto(uri)) ?? null;
  if (saved !== null) emitBackdropPhotoUri(saved);
  return saved !== null;
}

export function clearBackdropPhotoUri(): void {
  NativeWindowGlass?.clearBackdropPhotoUri();
  emitBackdropPhotoUri(null);
}

export function subscribeBackdropPhotoUri(listener: () => void): () => void {
  backdropListeners.add(listener);
  return () => backdropListeners.delete(listener);
}

/** One-shot route to reopen after toggling Solid/Glass relaunched the activity. */
export function consumeWindowGlassRestorePath(): string | null {
  return NativeWindowGlass?.consumeRestorePath() ?? null;
}

export function subscribeDesktopColors(listener: (json: string) => void): () => void {
  const subscription = NativeWindowGlass?.addListener("onDesktopColorsChange", (event) =>
    listener(event.colors),
  );
  return () => subscription?.remove();
}
