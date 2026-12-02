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
