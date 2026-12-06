import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export type AuthResult = "success" | "cancelled" | "failed" | "unavailable";

interface Z0SystemSurfacesNative {
  canAuthenticate(): boolean;
  authenticate(title: string): Promise<AuthResult>;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<Z0SystemSurfacesNative>("Z0SystemSurfaces")
    : null;

/** False when the device has no enrolled biometric or screen lock (or off Android). */
export const canAuthenticate = (): boolean => native?.canAuthenticate() ?? false;

export const authenticate = (title: string): Promise<AuthResult> =>
  native ? native.authenticate(title) : Promise.resolve("unavailable");
