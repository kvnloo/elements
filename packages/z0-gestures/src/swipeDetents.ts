/**
 * Two-detent thread-card swipe: short arms Snooze, long arms Settle. Claims only rightward,
 * mostly-horizontal drags outside the 36dp back-gesture edge. Each detent disarms below its
 * arm offset (hysteresis) so a wobbling finger never flaps haptics.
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
function swipeGeometry(override?: SwipeGeometry): SwipeGeometry {
  "worklet";
  // Built inside the worklet: Reanimated does not capture module constants referenced from
  // default parameters, so a `= DEFAULT_SWIPE_GEOMETRY` default throws on the UI thread.
  return (
    override ?? {
      snoozeArm: 64,
      snoozeDisarm: 40,
      settleArm: 176,
      settleDisarm: 148,
      overscrollResistance: 0.35,
      maxTravel: 240,
      claimSlop: 10,
      edgeGuard: 36,
      flingVelocity: 800,
    }
  );
}

export const DEFAULT_SWIPE_GEOMETRY: SwipeGeometry = swipeGeometry();

/**
 * Reach-adaptive Settle geometry so right-thumb drags from the middle/right half of a wide
 * phone can still arm Settle before hitting the screen edge.
 */
export function adaptiveSwipeGeometry(
  cardWidth: number,
  startX: number,
  screenWidth: number,
  baseOverride?: SwipeGeometry,
): SwipeGeometry {
  "worklet";
  const base = swipeGeometry(baseOverride);
  if (
    !Number.isFinite(cardWidth) ||
    cardWidth <= 0 ||
    !Number.isFinite(screenWidth) ||
    screenWidth <= 0
  ) {
    return base;
  }
  const byCard = Math.round(0.42 * cardWidth);
  const byEdge = Math.round(screenWidth - startX - 24);
  const settleArm = Math.max(base.snoozeArm + 36, Math.min(base.settleArm, byCard, byEdge));
  const settleDisarm = Math.max(base.snoozeArm + 16, settleArm - 28);
  return {
    ...base,
    settleArm,
    settleDisarm,
  };
}

/** Detent after the finger moves to `dx`, given the detent it was showing. */
export function nextDetent(
  previous: SwipeDetent,
  dx: number,
  geometryOverride?: SwipeGeometry,
): SwipeDetent {
  "worklet";
  const geometry = swipeGeometry(geometryOverride);
  if (dx >= geometry.settleArm) return "settle";
  if (previous === "settle" && dx >= geometry.settleDisarm) return "settle";
  if (dx >= geometry.snoozeArm) return "snooze";
  if (previous !== "none" && dx >= geometry.snoozeDisarm) return "snooze";
  return "none";
}

/** Card translation for a finger offset: 1:1 to settleArm, then resisted and capped. */
export function trackOffset(dx: number, geometryOverride?: SwipeGeometry): number {
  "worklet";
  const geometry = swipeGeometry(geometryOverride);
  if (dx <= 0) return 0;
  if (dx <= geometry.settleArm) return dx;
  const resisted = geometry.settleArm + (dx - geometry.settleArm) * geometry.overscrollResistance;
  return Math.min(resisted, geometry.maxTravel);
}

export type ClaimDecision = "claim" | "pending" | "yield";

export function arbitrateCardSwipe(
  start: { readonly x: number },
  delta: { readonly dx: number; readonly dy: number },
  geometryOverride?: SwipeGeometry,
): ClaimDecision {
  "worklet";
  const geometry = swipeGeometry(geometryOverride);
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
  "worklet";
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
  geometryOverride?: SwipeGeometry,
): "snooze" | "settle" | "cancel" {
  "worklet";
  const geometry = swipeGeometry(geometryOverride);
  if (detent !== "none") return detent;
  return velocity > geometry.flingVelocity && dx >= geometry.claimSlop ? "snooze" : "cancel";
}
