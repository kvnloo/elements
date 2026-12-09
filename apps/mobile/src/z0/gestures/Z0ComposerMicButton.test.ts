import { describe, expect, it } from "vite-plus/test";

import {
  isDictationAvailableForMode,
  parseZ0ComposerMicMode,
  resolveComposerMicGesture,
  resolveEffectiveMicMode,
  toggleZ0ComposerMicMode,
} from "./micButtonLogic";

describe("Z0ComposerMicButton logic", () => {
  it("parses and toggles remembered composer mic mode", () => {
    expect(parseZ0ComposerMicMode(undefined)).toBe("dictate");
    expect(parseZ0ComposerMicMode("live")).toBe("live");
    expect(toggleZ0ComposerMicMode("dictate")).toBe("live");
    expect(toggleZ0ComposerMicMode("live")).toBe("dictate");
  });

  it("falls back cleanly when OS dictation is unavailable and live voice is active", () => {
    expect(resolveEffectiveMicMode("dictate", false, true)).toBe("live");
    expect(resolveEffectiveMicMode("live", true, true)).toBe("live");
    expect(resolveEffectiveMicMode("dictate", true, true)).toBe("dictate");
    expect(resolveEffectiveMicMode("dictate", false, false)).toBeNull();
  });

  describe("tri-state dictation availability (first-paint mic state)", () => {
    // [preferred, availability, liveVoiceEnabled, optimistic] -> expected mode
    const matrix: ReadonlyArray<
      readonly [
        "dictate" | "live",
        "checking" | "available" | "unavailable",
        boolean,
        boolean,
        "dictate" | "live" | null,
      ]
    > = [
      // checking, optimistic (Android API >= 31): hold the remembered mode, never flash Live.
      ["dictate", "checking", true, true, "dictate"],
      ["live", "checking", true, true, "live"],
      ["dictate", "checking", false, true, "dictate"],
      ["live", "checking", false, true, "dictate"],
      // checking, not optimistic: behaves like unavailable (old behaviour).
      ["dictate", "checking", true, false, "live"],
      ["live", "checking", true, false, "live"],
      ["dictate", "checking", false, false, null],
      // available
      ["dictate", "available", true, true, "dictate"],
      ["live", "available", true, true, "live"],
      ["dictate", "available", false, true, "dictate"],
      ["live", "available", false, true, "dictate"],
      // unavailable resolves cleanly to Live, or hides the mic when Live is off.
      ["dictate", "unavailable", true, true, "live"],
      ["live", "unavailable", true, true, "live"],
      ["dictate", "unavailable", false, true, null],
      ["live", "unavailable", false, true, null],
    ];
    it.each(matrix)("%s / %s / live=%s / optimistic=%s -> %s", (p, a, live, opt, expected) => {
      expect(resolveEffectiveMicMode(p, a, live, opt)).toBe(expected);
    });

    it("never flips mode when the probe settles available after an optimistic first paint", () => {
      for (const preferred of ["dictate", "live"] as const) {
        expect(resolveEffectiveMicMode(preferred, "checking", true, true)).toBe(
          resolveEffectiveMicMode(preferred, "available", true, true),
        );
      }
    });

    it("flips to Live only when the probe definitively resolves unavailable", () => {
      expect(resolveEffectiveMicMode("dictate", "checking", true, true)).toBe("dictate");
      expect(resolveEffectiveMicMode("dictate", "unavailable", true, true)).toBe("live");
    });

    it("collapses availability with isDictationAvailableForMode", () => {
      expect(isDictationAvailableForMode(true, false)).toBe(true);
      expect(isDictationAvailableForMode(false, true)).toBe(false);
      expect(isDictationAvailableForMode("available", false)).toBe(true);
      expect(isDictationAvailableForMode("unavailable", true)).toBe(false);
      expect(isDictationAvailableForMode("checking", true)).toBe(true);
      expect(isDictationAvailableForMode("checking", false)).toBe(false);
    });
  });

  it("routes tap, hold, slide-up live switch, and slide-inward dictate switch deterministically", () => {
    expect(
      resolveComposerMicGesture({
        intent: "primary_tap",
        currentMode: "live",
        dictationAvailable: true,
        liveVoiceEnabled: true,
      }),
    ).toEqual({ kind: "launch", mode: "live" });

    expect(
      resolveComposerMicGesture({
        intent: "slide_up_lock",
        currentMode: "dictate",
        dictationAvailable: true,
        liveVoiceEnabled: true,
      }),
    ).toEqual({ kind: "launch", mode: "live" });

    expect(
      resolveComposerMicGesture({
        intent: "slide_inward_quick",
        currentMode: "live",
        dictationAvailable: true,
        liveVoiceEnabled: true,
      }),
    ).toEqual({ kind: "launch", mode: "dictate" });

    expect(
      resolveComposerMicGesture({
        intent: "bloom_radial",
        currentMode: "dictate",
        dictationAvailable: true,
        liveVoiceEnabled: true,
      }),
    ).toEqual({ kind: "open_chooser" });
  });
});
