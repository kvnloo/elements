/** App state for the phantomat surface: zoom level, orb dock, inline card updates, ink chips. */
import {
  dock,
  FREE,
  reconcile,
  resolveDrop,
  streamInline,
  type InlineUpdates,
  type OrbDockState,
} from "@t3tools/z0-phantomat/orb-dock";
import type { PromptChip } from "@t3tools/z0-phantomat/ink";
import { settleLevel, ZOOM_LEVELS } from "@t3tools/z0-phantomat/zoom";

import { createStore } from "../store";
import { measureCards, registeredCardIds } from "./cardRegistry";

export interface PhantomatState {
  /** Continuous zoom position: Dock 0, Thread 1, Ripple Canvas 2. Rests on Thread. */
  readonly z: number;
  readonly dock: OrbDockState;
  readonly inline: InlineUpdates;
  readonly chip: PromptChip | null;
}

export const REST_Z = 1;
export const phantomat = createStore<PhantomatState>({
  z: REST_Z,
  dock: FREE,
  inline: {},
  chip: null,
});

export const setZoom = (z: number): void => phantomat.set((s) => ({ ...s, z }));
export const settleZoom = (z: number, velocity: number): void =>
  phantomat.set((s) => ({
    ...s,
    z: ZOOM_LEVELS.indexOf(settleLevel(z, velocity)),
  }));
export const setChip = (chip: PromptChip | null): void => phantomat.set((s) => ({ ...s, chip }));

/** Dock the orb on whatever card sits under `point` (window dp). Empty space keeps the state. */
export async function dropOrb(point: { readonly x: number; readonly y: number }): Promise<void> {
  const cards = await measureCards();
  phantomat.set((s) => ({ ...s, dock: dock(s.dock, resolveDrop(point, cards)) }));
}

/** A typed prompt chip lands on its own card, whether or not the orb is docked there. */
export const streamToCard = (cardId: string, text: string): void =>
  phantomat.set((s) => ({
    ...s,
    inline: streamInline(s.inline, { kind: "docked", cardId }, text),
  }));

export const undockOrb = (): void => phantomat.set((s) => ({ ...s, dock: FREE }));

/** Spoken or typed text streams into the docked card only. */
export const streamToDocked = (text: string): void =>
  phantomat.set((s) => ({ ...s, inline: streamInline(s.inline, s.dock, text) }));

/** Drop dock state and updates for cards that left the feed. */
export function reconcileCards(): void {
  const ids = new Set(registeredCardIds());
  phantomat.set((s) => {
    const next = reconcile(
      s.dock,
      s.inline,
      [...ids].map((id) => ({
        id,
        threadId: "",
        kind: "",
        title: "",
        rect: { x: 0, y: 0, width: 0, height: 0 },
      })),
    );
    return next.state === s.dock && next.updates === s.inline
      ? s
      : { ...s, dock: next.state, inline: next.updates };
  });
}
