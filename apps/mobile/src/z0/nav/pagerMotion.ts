/**
 * Pure pager math and Dash-inspired critically-damped / velocity-matched settle curves
 * shared by GesturePager (UI thread) and GelNav. All curves are worklets.
 */

export const PAGER_FAIL_RIGHT_PX = 8;
export const PAGER_ACTIVE_PX = 12;
export const PAGER_UNREACHABLE_PX = 1e5;
/** How far the release velocity projects the settle target, in seconds. */
const FLING_PROJECTION_S = 0.12;
const NAV_MIN_MS = 80;
const NAV_NEAR_MS = 140;
const NAV_FAR_MS = 180;

/** Normalized critically damped spring progress on [0, 1] with hard completion at t = 1. */
export function criticalProgress(t: number): number {
  "worklet";
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return (1 - (1 + 9 * t) * Math.exp(-9 * t)) / (1 - 10 * Math.exp(-9));
}

/** Sub-linear distance timing: longer travel gets a bounded increase up to `far`. */
export function distanceDuration(
  distance: number,
  near: number,
  far: number,
  span: number,
): number {
  "worklet";
  if (!(span > 0) || !Number.isFinite(distance)) return near;
  const fraction = Math.min(1, Math.abs(distance) / span);
  return Math.round(near + (far - near) * Math.sqrt(fraction));
}

/** One page settles in 140ms; a four-page jump takes 180ms (Dash motion budget). */
export function pageDuration(pages: number): number {
  "worklet";
  return distanceDuration(Math.max(0, Math.abs(pages) - 1), NAV_NEAR_MS, NAV_FAR_MS, 3);
}

/** Signed velocity in pages/s (same sign as `distance`). Bounded and velocity-matched. */
export function navDuration(distance: number, velocity: number, reduced = false): number {
  "worklet";
  if (reduced) return 0;
  const base = pageDuration(distance);
  const toward = distance * velocity > 0;
  return toward
    ? Math.round(Math.max(NAV_MIN_MS, Math.min(base, Math.abs(distance / velocity) * 1000)))
    : base;
}

/** Monotone Hermite settle preserving release velocity cleanly without overshoot. */
export function navProgress(
  t: number,
  distance: number,
  velocity: number,
  duration: number,
): number {
  "worklet";
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (duration <= 0) return 1;
  const slope =
    distance === 0 ? 0 : Math.max(0, Math.min(3, (velocity * duration) / (1000 * distance)));
  return (slope - 2) * t * t * t + (3 - 2 * slope) * t * t + slope * t;
}

/** No rubber-band: progress is hard-clamped to [0, last]. */
export function clampPage(progress: number, last: number): number {
  "worklet";
  return Math.max(0, Math.min(last, progress));
}

/** Finger-to-progress, 1:1. Dragging left (negative dx) advances the page. */
export function dragProgress(
  start: number,
  translationX: number,
  pageWidth: number,
  last: number,
): number {
  "worklet";
  if (!(pageWidth > 0)) return clampPage(start, last);
  return clampPage(start - translationX / pageWidth, last);
}

/** Release target in pages. `velocityX` is screen px/s, positive rightward. */
export function settleTarget(
  progress: number,
  velocityX: number,
  pageWidth: number,
  last: number,
): number {
  "worklet";
  if (!(pageWidth > 0)) return Math.round(clampPage(progress, last));
  const pagesPerSecond = -velocityX / pageWidth;
  return Math.round(clampPage(progress + pagesPerSecond * FLING_PROJECTION_S, last));
}

/** Tap/programmatic settle duration in ms (0 under reduced motion). */
export function settleDuration(pages: number, reduced: boolean): number {
  "worklet";
  return navDuration(pages, 0, reduced);
}

/**
 * Right edge of the pan's horizontal fail range. At page 0 a rightward pan fails before it can
 * activate, so the enclosing card swipe claims it with no pager rubber-band. Elsewhere it never fails.
 */
export function failRightOffset(progress: number): number {
  "worklet";
  return progress <= 0.001 ? PAGER_FAIL_RIGHT_PX : PAGER_UNREACHABLE_PX;
}
