import type { MicChordIntent } from "@t3tools/z0-gestures/mic-chord";

export type Z0ComposerMicMode = "dictate" | "live";

export function parseZ0ComposerMicMode(raw: unknown): Z0ComposerMicMode {
  return raw === "live" ? "live" : "dictate";
}

export function toggleZ0ComposerMicMode(mode: Z0ComposerMicMode): Z0ComposerMicMode {
  return mode === "live" ? "dictate" : "live";
}

/**
 * On-device dictation availability as the composer sees it. "checking" is the window before the
 * first ML Kit probe settles; treating it as "unavailable" makes first paint show the Live pill
 * and then flip to the mic icon.
 */
export type DictationAvailability = "checking" | "available" | "unavailable";

/**
 * Collapses the tri-state to a boolean for mode resolution. While "checking", dictation counts
 * as available only when `optimisticWhileChecking` (platform can run it); a probe that resolves
 * "unavailable" then falls back to Live as before.
 */
export function isDictationAvailableForMode(
  availability: DictationAvailability | boolean,
  optimisticWhileChecking: boolean,
): boolean {
  if (typeof availability === "boolean") return availability;
  if (availability === "checking") return optimisticWhileChecking;
  return availability === "available";
}

/** Resolves effective composer mic mode when OS dictation is unavailable (or still being probed). */
export function resolveEffectiveMicMode(
  preferred: Z0ComposerMicMode,
  dictation: DictationAvailability | boolean,
  liveVoiceEnabled: boolean,
  optimisticWhileChecking = true,
): Z0ComposerMicMode | null {
  const dictationAvailable = isDictationAvailableForMode(dictation, optimisticWhileChecking);
  if (preferred === "live" && liveVoiceEnabled) return "live";
  if (preferred === "dictate" && dictationAvailable) return "dictate";
  if (liveVoiceEnabled) return "live";
  if (dictationAvailable) return "dictate";
  return null;
}

export type ComposerMicGestureOutcome =
  | { readonly kind: "launch"; readonly mode: Z0ComposerMicMode }
  | { readonly kind: "open_chooser" }
  | { readonly kind: "cancel" }
  | { readonly kind: "none" };

/** Maps low-level thumb chord classification onto concrete Dash-style composer mic actions. */
export function resolveComposerMicGesture(input: {
  readonly intent: MicChordIntent;
  readonly currentMode: Z0ComposerMicMode;
  readonly dictationAvailable: boolean;
  readonly liveVoiceEnabled: boolean;
}): ComposerMicGestureOutcome {
  switch (input.intent) {
    case "primary_tap": {
      const target = resolveEffectiveMicMode(
        input.currentMode,
        input.dictationAvailable,
        input.liveVoiceEnabled,
      );
      return target ? { kind: "launch", mode: target } : { kind: "none" };
    }
    case "slide_up_lock":
      return input.liveVoiceEnabled ? { kind: "launch", mode: "live" } : { kind: "cancel" };
    case "slide_inward_quick":
      return input.dictationAvailable
        ? { kind: "launch", mode: "dictate" }
        : input.liveVoiceEnabled
          ? { kind: "launch", mode: "live" }
          : { kind: "none" };
    case "bloom_radial":
      return { kind: "open_chooser" };
    case "slide_cancel":
      return { kind: "cancel" };
    case "idle":
      return { kind: "none" };
  }
}
