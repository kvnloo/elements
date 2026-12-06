/* oxlint-disable t3code/no-untranslated-copy -- model-facing instruction; English-only. */
import { createStore } from "../store";

/**
 * Eyes-Free / Driving (voice-only). In memory on purpose: a phone that reopens straight into a
 * voice-only screen is a trap, so every cold start begins with the normal UI.
 */
export const drivingMode = createStore<boolean>(false);

/** The one line the realtime model gets when the mode flips, so spoken replies match the screen. */
export function drivingInstruction(on: boolean): string {
  return on
    ? "Driving mode is on. The user cannot look at the screen. Answer in at most two short spoken sentences, never refer to anything visual, and ask a yes/no question before any irreversible action."
    : "Driving mode is off. The user can see the screen again; normal answers are fine.";
}
