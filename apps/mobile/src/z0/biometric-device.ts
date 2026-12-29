import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

import type { BiometricDevice } from "./biometric-gate";

/**
 * Native seams for the biometric gate. Gated items use SecureStore `requireAuthentication`: on
 * Android the value is encrypted with a Keystore key bound to a strong biometric (BiometricPrompt,
 * invalidated when fingerprints change); on iOS it is Keychain + biometryCurrentSet.
 */
export const expoBiometricDevice: BiometricDevice = {
  capability: async () => {
    const [hasHardware, isEnrolled, level] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ]);
    return { hasHardware, isEnrolled, level };
  },
  vault: {
    get: (key, gate) =>
      SecureStore.getItemAsync(
        key,
        gate
          ? {
              requireAuthentication: true,
              authenticationPrompt: gate.prompt,
              keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
            }
          : undefined,
      ),
    set: (key, value, gated) =>
      SecureStore.setItemAsync(
        key,
        value,
        gated
          ? {
              requireAuthentication: true,
              authenticationPrompt: "Enrol this phone for fingerprint approvals",
              keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
            }
          : undefined,
      ),
    remove: (key) => SecureStore.deleteItemAsync(key),
  },
};
