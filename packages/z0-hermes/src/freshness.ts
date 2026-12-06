/**
 * Every number the UI shows from the gateway (usage, lane state, board) carries the time it was
 * fetched. A value older than `maxAgeMs` is stale and the UI must say so instead of showing it as
 * live. The 60s default is the W2.2 contract for usage and lane freshness.
 */
export const FRESH_MAX_AGE_MS = 60_000;

export interface Stamped<T> {
  readonly value: T;
  /** Epoch ms the gateway answered. */
  readonly fetchedAt: number;
}

export type Freshness = "fresh" | "stale" | "never";

export const stamp = <T>(value: T, now: number): Stamped<T> => ({ value, fetchedAt: now });

export function freshnessOf(
  stamped: Stamped<unknown> | null | undefined,
  now: number,
  maxAgeMs: number = FRESH_MAX_AGE_MS,
): Freshness {
  if (!stamped) return "never";
  return now - stamped.fetchedAt <= maxAgeMs ? "fresh" : "stale";
}

/** Whole seconds since the fetch, never negative (clock skew), for "updated 12s ago" labels. */
export const ageSeconds = (stamped: Stamped<unknown>, now: number): number =>
  Math.max(0, Math.floor((now - stamped.fetchedAt) / 1000));

/**
 * Polling keeps a value inside the budget: refetch once it has used half of it, so one missed
 * poll still leaves the value fresh.
 */
export const needsRefetch = (
  stamped: Stamped<unknown> | null | undefined,
  now: number,
  maxAgeMs: number = FRESH_MAX_AGE_MS,
): boolean => !stamped || now - stamped.fetchedAt >= maxAgeMs / 2;
