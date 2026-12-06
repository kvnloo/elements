/**
 * Progressive two-detent swipe for thread cards (Kevin 19:53 CST, Fable 5.2 reviewed spec):
 * a short swipe arms Snooze, a longer swipe arms Settle. Replaces the two-button reveal.
 *
 * Arbitration: the card only claims a horizontal drag when it starts rightward (Page 0 is the
 * first pager page, so rightward is free), is mostly horizontal, and does not start in the
 * 36dp system back-gesture edge. Leftward drags belong to the global pager.
 *
 * Hysteresis: each detent arms at one offset and disarms at a smaller one, so a finger
 * wobbling on the boundary never flaps haptics or the underlay.
 */
export type SwipeDetent = "none" | "snooze" | "settle";

export interface SwipeGeometry {
  readonly snoozeArm: number;
  readonly snoozeDisarm: number;
  readonly settleArm: number;
  readonly settleDisarm: number;
  /** Track 1:1 up to settleArm, then `overscrollResistance` of the excess, capped at `maxTravel`. */
  readonly overscrollResistance: number;
  readonly maxTravel: number;
  readonly claimSlop: number;
  readonly edgeGuard: number;
  /** A fling faster than this (dp/s) short of settleArm still only commits Snooze. */
  readonly flingVelocity: number;
}

/** dp, tuned for a 384dp S25 / ~352dp card. */
export const DEFAULT_SWIPE_GEOMETRY: SwipeGeometry = {
  snoozeArm: 64,
  snoozeDisarm: 40,
  settleArm: 176,
  settleDisarm: 148,
  overscrollResistance: 0.35,
  maxTravel: 240,
  claimSlop: 10,
  edgeGuard: 36,
  flingVelocity: 800,
};

/** Detent after the finger moves to `dx`, given the detent it was showing. */
export function nextDetent(
  previous: SwipeDetent,
  dx: number,
  geometry: SwipeGeometry = DEFAULT_SWIPE_GEOMETRY,
): SwipeDetent {
  if (dx >= geometry.settleArm) return "settle";
  if (previous === "settle" && dx >= geometry.settleDisarm) return "settle";
  if (dx >= geometry.snoozeArm) return "snooze";
  if (previous !== "none" && dx >= geometry.snoozeDisarm) return "snooze";
  return "none";
}

/** Card translation for a finger offset: 1:1 to settleArm, then resisted and capped. */
export function trackOffset(dx: number, geometry: SwipeGeometry = DEFAULT_SWIPE_GEOMETRY): number {
  if (dx <= 0) return 0;
  if (dx <= geometry.settleArm) return dx;
  const resisted = geometry.settleArm + (dx - geometry.settleArm) * geometry.overscrollResistance;
  return Math.min(resisted, geometry.maxTravel);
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

/** Which tick to play when the armed detent changes; null when nothing changed. */
export type DetentHaptic = "light" | "medium" | "soft";

export function detentHaptic(previous: SwipeDetent, next: SwipeDetent): DetentHaptic | null {
  if (previous === next) return null;
  if (next === "settle") return "medium";
  if (next === "snooze" && previous === "none") return "light";
  return "soft";
}

/**
 * Release commits the armed detent only. A fast rightward fling that stopped short of
 * settleArm commits Snooze at most; Settle needs the finger to have reached it.
 */
export function commitAction(
  detent: SwipeDetent,
  velocity = 0,
  dx = 0,
  geometry: SwipeGeometry = DEFAULT_SWIPE_GEOMETRY,
): "snooze" | "settle" | "cancel" {
  if (detent !== "none") return detent;
  return velocity > geometry.flingVelocity && dx >= geometry.claimSlop ? "snooze" : "cancel";
}
