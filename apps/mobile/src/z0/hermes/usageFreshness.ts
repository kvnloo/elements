/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import {
  FRESH_MAX_AGE_MS,
  ageSeconds,
  freshnessOf,
  type Stamped,
} from "@t3tools/z0-hermes/freshness";

/**
 * J1/A7 usage-meter freshness contract (<= 60s). Polling runs at a quarter of the budget so a value
 * is refetched at <= 30s + one tick (<= 45s) and one missed poll still leaves it inside 60s.
 */
export const HERMES_POLL_MS = 15_000;

export type UsageBannerKind = "loading" | "unreachable" | "stale" | "fresh";

export interface UsageBanner {
  readonly kind: UsageBannerKind;
  /** Null when the meter is fresh and no banner is shown. */
  readonly text: string | null;
}

export interface UsageBannerInput {
  readonly usage: Stamped<unknown> | null;
  /** True once at least one refresh attempt has finished since the link was set. */
  readonly attempted: boolean;
  /** Consecutive finished refreshes whose usage fetch did not advance the stamp. */
  readonly failures: number;
  readonly now: number;
  readonly maxAgeMs?: number;
}

/**
 * A cold launch with no stamped value and a failed fetch must say "unreachable", never show an empty
 * screen; a stale value must say how old it is; a value is only silent while inside the budget.
 */
export function usageBanner(input: UsageBannerInput): UsageBanner {
  const { usage, attempted, failures, now, maxAgeMs = FRESH_MAX_AGE_MS } = input;
  const freshness = freshnessOf(usage, now, maxAgeMs);
  if (freshness === "never") {
    return failures > 0
      ? { kind: "unreachable", text: "Gateway unreachable · usage not loaded" }
      : { kind: "loading", text: attempted ? "Usage not available yet" : "Loading usage…" };
  }
  if (freshness === "fresh") return { kind: "fresh", text: null };
  const age = usage ? ageSeconds(usage, now) : 0;
  return failures > 0
    ? { kind: "unreachable", text: `Gateway unreachable · last usage ${age}s ago` }
    : { kind: "stale", text: `Usage stale · ${age}s ago` };
}

/**
 * The next failure count. The gateway is reachable when any source answered at `now` (an empty usage
 * payload keeps the old stamp but is not an outage); only a refresh where nothing advanced counts.
 */
export function nextFailureCount(
  previousFailures: number,
  sources: ReadonlyArray<Stamped<unknown> | null>,
  now: number,
): number {
  return sources.some((source) => source !== null && source.fetchedAt === now)
    ? 0
    : previousFailures + 1;
}
