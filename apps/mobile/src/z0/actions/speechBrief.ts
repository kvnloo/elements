import { createStore } from "../store";

/**
 * The companion visual for a live call: raw `taku.feed-card/1` envelopes (the same JSON an agent
 * emits in a `z0_card` fence) shown in a sheet beside the orb. Raw on purpose; `RoutedFeedCard`
 * validates at render, so the store never trusts a model's payload.
 */
export interface SpeechBriefState {
  readonly cards: ReadonlyArray<unknown>;
  readonly open: boolean;
}

export const MAX_BRIEF_CARDS = 4;

export const speechBrief = createStore<SpeechBriefState>({ cards: [], open: false });

export function showSpeechBrief(cards?: ReadonlyArray<unknown>): number {
  const next = cards === undefined ? speechBrief.get().cards : cards.slice(0, MAX_BRIEF_CARDS);
  speechBrief.set({ cards: next, open: next.length > 0 });
  return next.length;
}

export function hideSpeechBrief(): void {
  speechBrief.set((state) => (state.open ? { ...state, open: false } : state));
}

/** Ends with the call: a brief from a finished call must not greet the next one. */
export function clearSpeechBrief(): void {
  speechBrief.set({ cards: [], open: false });
}
