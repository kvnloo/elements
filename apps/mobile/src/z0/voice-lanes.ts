import type { VoiceState } from "./continuous-voice";
import type { Z0LiveLanes } from "./z0live-lanes";

type LaneState = "idle" | "thinking" | "answered" | "failed";
type CallPhase = "idle" | "connecting" | "listening" | "thinking" | "speaking";
export interface VoiceLanesFrame {
  call: CallPhase;
  board: { epoch: number; entries: []; lanes: Record<string, LaneState> };
  config: { id: string; label?: string; model?: string }[];
}

/**
 * A lane projection may follow the newest session globally, not necessarily our call.
 * Use it only when its ID matches the ID minted for this call. The inbox routes are
 * already scoped to this call and supply the lanes that actually answered.
 */
export function voiceLanesFrame(
  state: VoiceState,
  sessionId?: string,
  sample?: Z0LiveLanes,
): VoiceLanesFrame {
  const matches = sessionId && sample?.sessionId === sessionId ? sample.lanes : [];
  const lanes = new Map<string, LaneState>();
  const config: VoiceLanesFrame["config"] = [];
  for (const route of state.routes ?? []) {
    if (route.lane !== "unknown" && /^[a-z0-9][\w.:-]{0,63}$/i.test(route.lane))
      lanes.set(route.lane, "answered");
  }
  for (const lane of matches) {
    lanes.set(
      lane.id,
      lane.status === "working"
        ? "thinking"
        : lane.status === "error"
          ? "failed"
          : lane.handoff
            ? "answered"
            : (lanes.get(lane.id) ?? "idle"),
    );
    config.push({ id: lane.id, label: lane.name, model: lane.model });
  }
  const phase = state.phase;
  const call =
    state.muted || phase === "error" ? "idle" : phase === "hearing" ? "listening" : phase;
  return { call, board: { epoch: 0, entries: [], lanes: Object.fromEntries(lanes) }, config };
}
