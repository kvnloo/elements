import { describe, expect, it } from "vite-plus/test";

import { orbFrame, orbMotion } from "./orb-phase";
import { voiceOrbPhase } from "./voice-orb";
import { voicePhase } from "./voice-phase";

describe("voicePhase", () => {
  it("starts idle and notifies subscribers once per distinct phase", () => {
    expect(voicePhase.get()).toBe("idle");
    const seen: string[] = [];
    const off = voicePhase.subscribe(() => seen.push(voicePhase.get()));
    voicePhase.set("connecting");
    voicePhase.set("connecting");
    voicePhase.set("listening");
    off();
    voicePhase.set("idle");
    expect(seen).toEqual(["connecting", "listening"]);
  });
});

describe("voiceOrbPhase", () => {
  it("maps every call phase onto the orb vocabulary", () => {
    expect(voiceOrbPhase("idle")).toBe("idle");
    expect(voiceOrbPhase("error")).toBe("idle");
    expect(voiceOrbPhase("hearing")).toBe("listening");
    expect(voiceOrbPhase("connecting")).toBe("connecting");
    expect(voiceOrbPhase("thinking")).toBe("thinking");
    expect(voiceOrbPhase("speaking")).toBe("speaking");
  });

  it("idle is still, speaking pulses outward from rest size", () => {
    expect(orbMotion("idle").animated).toBe(false);
    const speaking = orbMotion("speaking");
    const scales = [0, 0.03, 0.07, 0.11].map((p) => orbFrame(speaking, p).scale);
    expect(Math.min(...scales)).toBeGreaterThanOrEqual(1);
  });
});
