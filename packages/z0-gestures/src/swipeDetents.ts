/**
 * Two-detent swipe for thread cards: short swipe selects Snooze, longer selects Settle.
 * A card claims only rightward, mostly horizontal drags outside the back-gesture edge.
 */
export type SwipeDetent = "none" | "snooze" | "settle";

export interface SwipeGeometry {
  readonly snoozeAt: number;
  readonly settleAt: number;
  readonly claimSlop: number;
  readonly edgeGuard: number;
}

/** dp. Snooze at ~24% of a 384dp card, settle at ~48%. */
export const DEFAULT_SWIPE_GEOMETRY: SwipeGeometry = {
  snoozeAt: 88,
  settleAt: 176,
  claimSlop: 10,
  edgeGuard: 24,
};

export function detentForOffset(
  dx: number,
  geometry: SwipeGeometry = DEFAULT_SWIPE_GEOMETRY,
): SwipeDetent {
  if (dx >= geometry.settleAt) return "settle";
  if (dx >= geometry.snoozeAt) return "snooze";
  return "none";
}

export type ClaimDecision = "claim" | "pending" | "yield";

export function arbitrateCardSwipe(
  start: { readonly x: number },
  delta: { readonly dx: number; readonly dy: number },
  geometry: SwipeGeometry = DEFAULT_SWIPE_GEOMETRY,
): ClaimDecision {
  if (start.x < geometry.edgeGuard) return "yield";
  if (delta.dx < -geometry.claimSlop) return "yield";
  const ax = Math.abs(delta.dx);
  const ay = Math.abs(delta.dy);
  if (ax < geometry.claimSlop && ay < geometry.claimSlop) return "pending";
  if (ay > ax) return "yield";
  return delta.dx > 0 ? "claim" : "pending";
}

/** Haptic fires once per detent crossing, in both directions. */
export function detentCrossing(previous: SwipeDetent, next: SwipeDetent): SwipeDetent | null {
  return previous === next ? null : next;
}

/** On release, commit the detent that was showing; "none" springs back. */
export function commitAction(detent: SwipeDetent): "snooze" | "settle" | "cancel" {
  return detent === "none" ? "cancel" : detent;
}
