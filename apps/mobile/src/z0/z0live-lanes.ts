import { object } from "./continuous-voice";

/** The lane projection a z0live broker reports for a call (subset of Dash's shared/z0live-lanes). */
export type Z0LaneStatus = "working" | "idle" | "error";
export interface Z0Lane {
  id: string;
  name: string;
  model?: string;
  status: Z0LaneStatus;
  step?: string;
  since: number;
  handoff?: { summary: string; result: string; at: number };
}
export interface Z0LiveLanes {
  sessionId: string;
  lanes: Z0Lane[];
  updated: number;
  now: number;
}

const HANDOFF_STATES = new Set(["verified", "corrected", "answered"]);

/** Parses GET /v1/lanes/status?session_id=... from the z0live broker into Z0LiveLanes. */
export function parseBrokerLaneStatus(raw: unknown): Z0LiveLanes | null {
  if (!object(raw) || typeof raw.session_id !== "string" || !raw.session_id) return null;
  if (!Array.isArray(raw.lanes)) return null;
  const now = typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0;
  const updated =
    typeof raw.active_at === "number" && Number.isFinite(raw.active_at) ? raw.active_at : now;
  const lanes: Z0Lane[] = [];
  for (const item of raw.lanes) {
    if (!object(item) || typeof item.id !== "string" || !item.id) continue;
    const rawState = typeof item.state === "string" ? item.state : "idle";
    const status: Z0LaneStatus =
      rawState === "thinking" ? "working" : rawState === "dead" ? "error" : "idle";
    const model =
      typeof item.resolved === "string" && item.resolved
        ? item.resolved
        : typeof item.model === "string" && item.model
          ? item.model
          : undefined;
    const role = typeof item.role === "string" && item.role ? item.role : undefined;
    const name = role ?? model ?? item.id;
    const step =
      typeof item.researching === "string" && item.researching
        ? item.researching
        : typeof item.error === "string" && item.error
          ? item.error
          : undefined;
    const entryText =
      object(item.entry) && typeof item.entry.text === "string" ? item.entry.text : "";
    const lane: Z0Lane = {
      id: item.id,
      name,
      ...(model ? { model } : {}),
      status,
      ...(step ? { step } : {}),
      since: updated,
      ...(HANDOFF_STATES.has(rawState)
        ? { handoff: { summary: rawState, result: entryText, at: updated } }
        : {}),
    };
    lanes.push(lane);
  }
  return { sessionId: raw.session_id, lanes, updated, now };
}
