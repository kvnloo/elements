import { requireOptionalNativeModule } from "expo";

import type { WindowGlassState } from "./native-window-glass";

export type { WindowGlassState } from "./native-window-glass";

interface T3WindowGlassModule {
  setGlass(enabled: boolean, blurDp: number): Promise<WindowGlassState>;
  state(): Promise<WindowGlassState>;
  readDesktopColors(): string | null;
  saveDesktopColors(json: string): boolean;
  extractWallpaperColors(): Promise<string | null>;
  extractColorsFromImageUri(uri: string): Promise<string | null>;
  clearDesktopColors(): void;
  thermalHeadroom?(): number;
  setMotionRefresh?(moving: boolean): Promise<boolean>;
  addListener(
    event: "onDesktopColorsChange",
    listener: (event: { readonly colors: string }) => void,
  ): { remove(): void };
}

const NativeWindowGlass = requireOptionalNativeModule<T3WindowGlassModule>("T3WindowGlass");
const UNAVAILABLE: WindowGlassState = { blurSupported: false, showsWallpaper: false };

// Older dev clients lack the module; everything degrades to the opaque window.
export const isWindowGlassAvailable = NativeWindowGlass !== null;
export const isSystemWallpaperSupported = NativeWindowGlass !== null;

export async function setWindowGlass(enabled: boolean, blurDp: number): Promise<WindowGlassState> {
  return NativeWindowGlass ? NativeWindowGlass.setGlass(enabled, blurDp) : UNAVAILABLE;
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

export async function extractColorsFromImageUri(uri: string): Promise<string | null> {
  return NativeWindowGlass ? NativeWindowGlass.extractColorsFromImageUri(uri) : null;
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

export function readBackdropPhotoUri(): string | null {
  return null;
}

export function clearBackdropPhotoUri(): void {}

export function subscribeBackdropPhotoUri(_listener: (uri: string | null) => void): () => void {
  return () => {};
}

export function subscribeDesktopColors(listener: (json: string) => void): () => void {
  const subscription = NativeWindowGlass?.addListener("onDesktopColorsChange", (event) =>
    listener(event.colors),
  );
  return () => subscription?.remove();
}
