import { createStore } from "../store";

/**
 * What the pad companion window reports. The pad and the main window run on one JS runtime, so a
 * plain store is the whole transport: no broadcast, no IPC.
 */
export interface PadState {
  /** Pointer position driven by trackpad drags, in dp from where the pad started. */
  readonly x: number;
  readonly y: number;
  readonly taps: number;
  readonly strokes: number;
}

export const padStore = createStore<PadState>({ x: 0, y: 0, taps: 0, strokes: 0 });
