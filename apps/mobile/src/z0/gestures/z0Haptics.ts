import {
  createHapticArbiter,
  HAPTIC_VOCABULARY,
  resolveHapticKind,
  type HapticKind,
} from "@t3tools/z0-gestures/haptic-vocabulary";
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

interface NativeZ0Haptics {
  play(descriptorJson: string): void;
}

const arbiter = createHapticArbiter();
let native: NativeZ0Haptics | null | undefined;

/** The S25 LRA engine; null on iOS, web, and builds without the module. Resolved once. */
function nativeEngine(): NativeZ0Haptics | null {
  if (native !== undefined) return native;
  native = null;
  if (Platform.OS !== "android") return native;
  try {
    const { requireOptionalNativeModule } = require("expo") as typeof import("expo");
    native = requireOptionalNativeModule<NativeZ0Haptics>("Z0Haptics");
  } catch {
    native = null;
  }
  return native;
}

/** Fallback when the native engine is missing: the closest expo-haptics word. */
function playExpoHaptic(kind: HapticKind): void {
  switch (kind) {
    case "touch":
    case "beat":
    case "bar":
      void Haptics.selectionAsync().catch(() => {});
      return;
    case "land":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      return;
    case "press":
    case "keep":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      return;
    case "release":
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid).catch(() => {});
      return;
    case "error":
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      return;
  }
}

/** Plays one vocabulary word, dropping it when a stronger word is still running. */
function play(name: string, reducedMotion: boolean): void {
  if (reducedMotion || Platform.OS === "web") return;
  const kind = resolveHapticKind(name);
  if (!arbiter.admit(kind, Date.now())) return;
  const engine = nativeEngine();
  if (engine) {
    try {
      engine.play(JSON.stringify(HAPTIC_VOCABULARY[kind]));
      return;
    } catch {
      // Fall through to expo-haptics.
    }
  }
  playExpoHaptic(kind);
}

export const z0Haptics = {
  touch: (reducedMotion = false) => play("touch", reducedMotion),
  land: (reducedMotion = false) => play("land", reducedMotion),
  /** A hold or force press fired. */
  press: (reducedMotion = false) => play("press", reducedMotion),
  keep: (reducedMotion = false) => play("keep", reducedMotion),
  release: (reducedMotion = false) => play("release", reducedMotion),
  error: (reducedMotion = false) => play("error", reducedMotion),
  tick: (reducedMotion = false) => play("tick", reducedMotion),
  detent: (reducedMotion = false) => play("detent", reducedMotion),
  confirm: (reducedMotion = false) => play("confirm", reducedMotion),
  softError: (reducedMotion = false) => play("softError", reducedMotion),
} as const;
