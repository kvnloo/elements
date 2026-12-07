import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export type AuthResult = "success" | "cancelled" | "failed" | "unavailable";

export interface CutoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface DisplayCutoutReading {
  readonly supported: boolean;
  readonly rects: ReadonlyArray<CutoutRect>;
  readonly density?: number;
  readonly windowWidth?: number;
  readonly windowHeight?: number;
  readonly safeInsetTop?: number;
  readonly statusBarTop?: number;
  readonly rotation?: number;
}

interface Z0SystemSurfacesNative {
  canAuthenticate(): boolean;
  authenticate(title: string): Promise<AuthResult>;
  readDisplayCutout(): DisplayCutoutReading | null;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<Z0SystemSurfacesNative>("Z0SystemSurfaces")
    : null;

/** False when the device has no enrolled biometric or screen lock (or off Android). */
export const canAuthenticate = (): boolean => native?.canAuthenticate() ?? false;

export const authenticate = (title: string): Promise<AuthResult> =>
  native ? native.authenticate(title) : Promise.resolve("unavailable");

export function readDisplayCutout(): DisplayCutoutReading | null {
  if (!native) return null;
  try {
    return native.readDisplayCutout();
  } catch {
    return null;
  }
}
