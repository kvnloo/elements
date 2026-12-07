import { createPersistedStore } from "../persistedStore";

/**
 * Typing-first is the default: entering a chat shows the full text composer. The
 * Zero-Keyboard voice-first dock (collapsed orb) is an explicit opt-in.
 */
const voiceFirstStore = createPersistedStore<boolean>(
  "z0.ux.voiceFirst",
  false,
  (raw) => (raw === "1" ? true : raw === "0" ? false : null),
  (value) => (value ? "1" : "0"),
);

export function useZ0VoiceFirst(): boolean {
  return voiceFirstStore.useStore((value) => value);
}

export function setZ0VoiceFirst(next: boolean): void {
  voiceFirstStore.persist(next);
}
