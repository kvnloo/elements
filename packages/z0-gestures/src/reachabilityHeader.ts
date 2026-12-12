/**
 * Two-stage pull-down for the Z0 reachability header: from compact, a pull past
 * REACH_EXPAND_DP opens it; from expanded, a pull past REACH_REFRESH_DP refreshes on release.
 * Android never reports a negative scroll offset, so pull distance comes from the pan's translation.
 */

/** Height of the reach slot the expanded header opens above the title row. */
export const REACH_SLOT_DP = 176;
export const REACH_PULL_DP = 120;
export const REACH_EXPAND_FRACTION = 0.4;
/** 40% of the pull distance. */
export const REACH_EXPAND_DP = REACH_PULL_DP * REACH_EXPAND_FRACTION;
export const REACH_COLLAPSE_DRAG_DP = 24;
export const REACH_COLLAPSE_SCROLL_DP = 28;
export const REACH_REFRESH_DP = 72;
export const REACH_TOP_EPSILON_DP = 4;
/** A fling this fast settles the header even before the distance threshold. */
export const REACH_FLING_VELOCITY = 800;
export const REACH_FLING_MIN_DP = 16;

export type ReachStage = "compact" | "expanded";

export interface ReachPullSession {
  /** Stage when the finger went down; stage 2 refresh needs a session that began expanded. */
  readonly startStage: ReachStage;
  /** True once the list has been at the top during this gesture. */
  readonly armed: boolean;
  /** Pan translation at the moment the session armed; distances are measured from here. */
  readonly armDy: number;
  /** Refresh threshold currently held (stage 2 only). */
  readonly refreshArmed: boolean;
}

export interface ReachPullFrame {
  readonly session: ReachPullSession;
  /** 0 compact .. 1 expanded, for the live drag feedback. */
  readonly progress: number;
  /** 0..1 toward the refresh threshold, stage 2 only. */
  readonly refreshProgress: number;
  /** True on the one frame the refresh threshold is crossed, for a haptic tick. */
  readonly crossedRefresh: boolean;
}

export interface ReachPullResult {
  readonly stage: ReachStage;
  readonly refresh: boolean;
  /** True when the release changed the stage, for the settle haptic. */
  readonly changed: boolean;
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function isAtTop(scrollY: number) {
  return Number.isFinite(scrollY) && scrollY <= REACH_TOP_EPSILON_DP;
}

function restingProgress(stage: ReachStage) {
  return stage === "expanded" ? 1 : 0;
}

export function beginReachPull(input: {
  readonly scrollY: number;
  readonly stage: ReachStage;
}): ReachPullSession {
  return {
    startStage: input.stage,
    armed: isAtTop(input.scrollY),
    armDy: 0,
    refreshArmed: false,
  };
}

/** Pull distance since the session armed; 0 while the list is still scrolled. */
export function reachPullDistance(session: ReachPullSession, dy: number) {
  return session.armed && Number.isFinite(dy) ? dy - session.armDy : 0;
}

export function updateReachPull(
  session: ReachPullSession,
  input: { readonly dy: number; readonly scrollY: number },
): ReachPullFrame {
  let next = session;
  // The list reached the top mid-gesture: start measuring from here so the pull does not jump.
  if (!next.armed && isAtTop(input.scrollY)) {
    next = { ...next, armed: true, armDy: Number.isFinite(input.dy) ? input.dy : 0 };
  }
  const distance = reachPullDistance(next, input.dy);
  if (!next.armed) {
    return {
      session: next,
      progress: restingProgress(next.startStage),
      refreshProgress: 0,
      crossedRefresh: false,
    };
  }
  if (next.startStage === "compact") {
    return {
      session: next,
      progress: clamp01(distance / REACH_PULL_DP),
      refreshProgress: 0,
      crossedRefresh: false,
    };
  }
  const refreshArmed = distance >= REACH_REFRESH_DP;
  const crossedRefresh = refreshArmed && !next.refreshArmed;
  return {
    session: { ...next, refreshArmed },
    progress: distance < 0 ? 1 - clamp01(-distance / REACH_PULL_DP) : 1,
    refreshProgress: clamp01(distance / REACH_REFRESH_DP),
    crossedRefresh,
  };
}

export function endReachPull(
  session: ReachPullSession,
  input: { readonly dy: number; readonly velocityY: number },
): ReachPullResult {
  const distance = reachPullDistance(session, input.dy);
  const velocity = Number.isFinite(input.velocityY) ? input.velocityY : 0;
  if (!session.armed) return { stage: session.startStage, refresh: false, changed: false };
  if (session.startStage === "compact") {
    const open =
      distance >= REACH_EXPAND_DP ||
      (velocity >= REACH_FLING_VELOCITY && distance >= REACH_FLING_MIN_DP);
    return { stage: open ? "expanded" : "compact", refresh: false, changed: open };
  }
  const collapse =
    distance <= -REACH_COLLAPSE_DRAG_DP ||
    (velocity <= -REACH_FLING_VELOCITY && distance <= -REACH_FLING_MIN_DP);
  if (collapse) return { stage: "compact", refresh: false, changed: true };
  return {
    stage: "expanded",
    refresh: session.refreshArmed && distance >= REACH_REFRESH_DP,
    changed: false,
  };
}

/** List scrolling away from the top collapses an expanded header. */
export function resolveReachScroll(input: {
  readonly offsetY: number;
  readonly stage: ReachStage;
}): ReachStage {
  if (input.stage === "expanded" && input.offsetY > REACH_COLLAPSE_SCROLL_DP) return "compact";
  return input.stage;
}
