import { useSyncExternalStore } from "react";

/**
 * How long the undo / re-time receipt stays above the composer.
 * The e2e harness (composer_swipe_checks.UNDO_BUDGET_S) must keep its swipe -> screenshot -> dump -> Undo
 * path inside this window; a harness unit test reads this line to enforce it.
 */
export const RECEIPT_MS = 8_000;

export interface ReceiptChoice {
  readonly id: string;
  readonly label: string;
  readonly apply: () => void;
}

export interface SwipeReceipt {
  readonly text: string;
  readonly undo: (() => void) | null;
  /** Re-time choices for a snooze; empty for a settle. */
  readonly retimes: ReadonlyArray<ReceiptChoice>;
}

let current: (SwipeReceipt & { readonly id: number }) | null = null;
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastSnoozeId: string | undefined;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function dismissReceipt(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (current === null) return;
  current = null;
  emit();
}

/** Replaces any open receipt; a new swipe supersedes the last one's undo. */
export function showReceipt(receipt: SwipeReceipt): void {
  if (timer !== null) clearTimeout(timer);
  current = { ...receipt, id: nextId++ };
  timer = setTimeout(dismissReceipt, RECEIPT_MS);
  emit();
}

/** The duration the next snooze swipe commits: the last one picked, else the first preset. */
export function pickSnoozePreset<T extends { readonly id: string }>(
  presets: ReadonlyArray<T>,
): T | undefined {
  return presets.find((preset) => preset.id === lastSnoozeId) ?? presets[0];
}

export function rememberSnoozePreset(id: string): void {
  lastSnoozeId = id;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSwipeReceipt() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

/** Test seam: observe the open receipt without React. */
export function subscribeForTest() {
  const stop = subscribe(() => {});
  return { current: () => current, stop };
}

/** Test seam: forget the open receipt and the remembered duration. */
export function resetSwipeReceipts(): void {
  dismissReceipt();
  lastSnoozeId = undefined;
}
