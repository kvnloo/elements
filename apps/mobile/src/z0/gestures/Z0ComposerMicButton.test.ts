import { describe, expect, it } from "vite-plus/test";

import {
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
