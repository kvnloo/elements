export interface WindowGlassState {
  readonly blurSupported: boolean;
  readonly showsWallpaper: boolean;
  readonly relaunching?: boolean;
}

/** The see-through window and desktop colors are Android-only. */
export const isWindowGlassAvailable = false;

export async function setWindowGlass(
  _enabled: boolean,
  _blurDp: number,
  _restorePath?: string,
): Promise<WindowGlassState> {
  return { blurSupported: false, showsWallpaper: false };
}

export async function readWindowGlassState(): Promise<WindowGlassState> {
  return { blurSupported: false, showsWallpaper: false };
}

export function readDesktopColorsJson(): string | null {
  return null;
}

export function saveDesktopColors(_json: string): boolean {
  return false;
}

export async function extractWallpaperColors(): Promise<string | null> {
  return null;
}

export async function peekWallpaperColors(): Promise<string | null> {
  return null;
}

export function subscribeWallpaperColors(_listener: (json: string | null) => void): () => void {
  return () => {};
}

export async function extractColorsFromImageUri(_uri: string): Promise<string | null> {
  return null;
}

export function clearDesktopColors(): void {}

export function readThermalHeadroom(): number {
  return Number.NaN;
}

export function setMotionRefresh(_moving: boolean): void {}

/** Whether system OS wallpaper extraction or live behind-window wallpaper blur is supported. */
export const isSystemWallpaperSupported = false;

export function consumeWindowGlassRestorePath(): string | null {
  return null;
}

/** Persistent user-selected photo backdrop URI used when system wallpaper is sandboxed. */

export function readBackdropPhotoUri(): string | null {
  return null;
}

export function clearBackdropPhotoUri(): void {}

export function subscribeBackdropPhotoUri(_listener: () => void): () => void {
  return () => {};
}

export function subscribeDesktopColors(_listener: (json: string) => void): () => void {
  return () => {};
}
