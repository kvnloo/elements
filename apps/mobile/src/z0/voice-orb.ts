import type { VoiceState } from "./continuous-voice";
import type { OrbPhase } from "./orb-phase";

/** Call phase is authoritative; screen visibility isn't activity. */
export function voiceOrbPhase(phase: VoiceState["phase"]): OrbPhase {
  switch (phase) {
    case "idle":
    case "error":
      return "idle";
    case "hearing":
      return "listening";
    default:
      return phase;
  }
}
