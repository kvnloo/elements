import { stamp, type Stamped } from "./freshness.ts";
import type { GatewayClient } from "./gateway.ts";
import { fetchBoard, type KanbanColumn } from "./kanban.ts";
import { fetchRoster, type Bot } from "./roster.ts";
import { fetchRoutines, type Routine } from "./routines.ts";

/** Token totals from `GET /api/analytics/usage` (today's window). */
export interface UsageTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly sessions: number;
}

export function parseUsage(payload: unknown): UsageTotals | null {
  if (typeof payload !== "object" || payload === null) return null;
  const totals = (payload as Record<string, unknown>)["totals"];
  if (typeof totals !== "object" || totals === null) return null;
  const t = totals as Record<string, unknown>;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    inputTokens: n(t["total_input"] ?? t["input_tokens"]),
    outputTokens: n(t["total_output"] ?? t["output_tokens"]),
    sessions: n(t["total_sessions"] ?? t["sessions"]),
  };
}

export interface GatewaySnapshot {
  readonly roster: Stamped<ReadonlyArray<Bot>> | null;
  readonly board: Stamped<ReadonlyArray<KanbanColumn>> | null;
  readonly routines: Stamped<ReadonlyArray<Routine>> | null;
  readonly usage: Stamped<UsageTotals> | null;
}

export const EMPTY_SNAPSHOT: GatewaySnapshot = {
  roster: null,
  board: null,
  routines: null,
  usage: null,
};

/**
 * Refreshes all four sources in parallel. A source that fails keeps its previous stamped value, so
 * its `fetchedAt` stops advancing and `freshnessOf` reports it stale; a failure never blanks the
 * UI or masquerades as fresh data.
 */
export async function refreshSnapshot(
  client: GatewayClient,
  previous: GatewaySnapshot,
  now: number,
): Promise<GatewaySnapshot> {
  const [roster, board, routines, usage] = await Promise.allSettled([
    fetchRoster(client),
    fetchBoard(client),
    fetchRoutines(client),
    client.getJson("/api/analytics/usage?days=1").then(parseUsage),
  ]);
  return {
    roster: roster.status === "fulfilled" ? stamp(roster.value, now) : previous.roster,
    board: board.status === "fulfilled" ? stamp(board.value, now) : previous.board,
    routines: routines.status === "fulfilled" ? stamp(routines.value, now) : previous.routines,
    usage:
      usage.status === "fulfilled" && usage.value ? stamp(usage.value, now) : previous.usage,
  };
}
