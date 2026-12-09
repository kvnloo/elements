export interface LiveActivityStatus {
  readonly callActive: boolean;
  readonly activeAgents: number;
  readonly pendingApprovals: number;
}

export type LiveActivityTone = "call" | "approvals" | "agents";

export interface LiveActivityPillModel {
  readonly visible: boolean;
  readonly label: string;
  readonly tone: LiveActivityTone;
  /** Only a call or a pending approval pulses; running agents keep a steady dot. */
  readonly pulses: boolean;
}

export const LIVE_ACTIVITY_MIN_TOUCH_DP = 44;

/** Pure model for the bottom-dock live activity pill (moved from the top island wing). */
export function resolveLiveActivityPill(
  status: LiveActivityStatus | undefined,
): LiveActivityPillModel {
  if (!status) return { visible: false, label: "", tone: "agents", pulses: false };
  const visible = status.callActive || status.activeAgents > 0 || status.pendingApprovals > 0;
  if (status.callActive) return { visible, label: "LIVE", tone: "call", pulses: true };
  if (status.pendingApprovals > 0) {
    return { visible, label: `${status.pendingApprovals}`, tone: "approvals", pulses: true };
  }
  return { visible, label: `${status.activeAgents}`, tone: "agents", pulses: false };
}

/** Pill sits on the thumb side of the dock, beside the voice/settings capsule (never overlapping it). */
export function resolveDockPillOrder(side: "left" | "right"): "row" | "row-reverse" {
  // The utility capsule is the thumb-edge anchor; the pill is its inner neighbour in both modes.
  return side === "left" ? "row-reverse" : "row";
}
