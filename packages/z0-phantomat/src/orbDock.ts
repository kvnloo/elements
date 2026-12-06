/**
 * Orb card-docking. The 120fps `z0live` orb is either free or docked on exactly one card.
 * While docked, speech targets that card's context and inline updates stream into that card only.
 */
import type { Rect } from "./zoom.ts";

export interface DockableCard {
  readonly id: string;
  readonly threadId: string;
  readonly kind: string;
  readonly title: string;
  readonly rect: Rect;
}

export type OrbDockState =
  | { readonly kind: "free" }
  | { readonly kind: "docked"; readonly cardId: string };

export const FREE: OrbDockState = { kind: "free" };

const contains = (r: Rect, px: number, py: number, pad: number): boolean =>
  px >= r.x - pad && px <= r.x + r.width + pad && py >= r.y - pad && py <= r.y + r.height + pad;

/** Card under the dropped orb. `magnetPx` widens each rect; ties go to the nearest center. */
export function resolveDrop(
  point: { readonly x: number; readonly y: number },
  cards: ReadonlyArray<DockableCard>,
  magnetPx = 24,
): DockableCard | null {
  let best: DockableCard | null = null;
  let bestDist = Infinity;
  for (const card of cards) {
    if (!contains(card.rect, point.x, point.y, magnetPx)) continue;
    const dx = card.rect.x + card.rect.width / 2 - point.x;
    const dy = card.rect.y + card.rect.height / 2 - point.y;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      best = card;
      bestDist = dist;
    }
  }
  return best;
}

/** Dropping on empty space keeps the current state; re-docking the same card is a no-op. */
export function dock(state: OrbDockState, card: DockableCard | null): OrbDockState {
  if (!card) return state;
  return state.kind === "docked" && state.cardId === card.id
    ? state
    : { kind: "docked", cardId: card.id };
}

/** Context the voice turn is scoped to. Null when free, or when the docked card is gone. */
export interface SpeechTarget {
  readonly cardId: string;
  readonly threadId: string;
  readonly kind: string;
  readonly title: string;
}
export function speechTarget(
  state: OrbDockState,
  cards: ReadonlyArray<DockableCard>,
): SpeechTarget | null {
  if (state.kind !== "docked") return null;
  const card = cards.find((c) => c.id === state.cardId);
  return card
    ? { cardId: card.id, threadId: card.threadId, kind: card.kind, title: card.title }
    : null;
}

/** Inline streamed updates per card, bounded so a long call cannot grow the store. */
export const MAX_INLINE_UPDATES = 20;
export type InlineUpdates = Readonly<Record<string, ReadonlyArray<string>>>;

export function streamInline(
  updates: InlineUpdates,
  state: OrbDockState,
  text: string,
): InlineUpdates {
  if (state.kind !== "docked" || text.trim() === "") return updates;
  const prev = updates[state.cardId] ?? [];
  return { ...updates, [state.cardId]: [...prev, text].slice(-MAX_INLINE_UPDATES) };
}

/** Drop dock state and updates for cards that no longer exist. */
export function reconcile(
  state: OrbDockState,
  updates: InlineUpdates,
  cards: ReadonlyArray<DockableCard>,
): { state: OrbDockState; updates: InlineUpdates } {
  const live = new Set(cards.map((c) => c.id));
  const kept = Object.fromEntries(Object.entries(updates).filter(([id]) => live.has(id)));
  return {
    state: state.kind === "docked" && !live.has(state.cardId) ? FREE : state,
    updates: kept,
  };
}
