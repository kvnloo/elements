import type { GatewayClient } from "./gateway.ts";

/** A routine is a Hermes cron job (PARITY #13/#26): rows equal `hermes cron list`. */
export interface Routine {
  readonly id: string;
  readonly name: string;
  readonly schedule: string;
  readonly paused: boolean;
  readonly profile: string | null;
  readonly nextRunAt: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function scheduleLabel(job: Record<string, unknown>): string {
  const display = str(job["schedule_display"]);
  if (display) return display;
  const schedule = job["schedule"];
  if (typeof schedule === "string") return schedule;
  if (isRecord(schedule)) return str(schedule["display"]) ?? str(schedule["expr"]) ?? "custom";
  return "custom";
}

/** `GET /api/cron/jobs` returns a bare list (or `{jobs: [...]}`). */
export function parseRoutines(payload: unknown): ReadonlyArray<Routine> {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload["jobs"])
      ? payload["jobs"]
      : [];
  const out: Routine[] = [];
  for (const job of list) {
    if (!isRecord(job)) continue;
    const id = str(job["id"]);
    if (!id) continue;
    out.push({
      id,
      name: str(job["name"]) ?? id,
      schedule: scheduleLabel(job),
      paused: job["enabled"] === false || job["state"] === "paused",
      profile: str(job["profile"]),
      nextRunAt: str(job["next_run_at"]),
    });
  }
  return out;
}

export async function fetchRoutines(client: GatewayClient): Promise<ReadonlyArray<Routine>> {
  return parseRoutines(await client.getJson("/api/cron/jobs?profile=all"));
}

const path = (r: Routine, verb: "pause" | "resume" | "trigger"): string =>
  `/api/cron/jobs/${encodeURIComponent(r.id)}/${verb}${
    r.profile ? `?profile=${encodeURIComponent(r.profile)}` : ""
  }`;

export const routineActions = {
  pause: (c: GatewayClient, r: Routine) => c.postJson(path(r, "pause")),
  resume: (c: GatewayClient, r: Routine) => c.postJson(path(r, "resume")),
  runNow: (c: GatewayClient, r: Routine) => c.postJson(path(r, "trigger")),
  toggle: (c: GatewayClient, r: Routine) =>
    c.postJson(path(r, r.paused ? "resume" : "pause")),
};
