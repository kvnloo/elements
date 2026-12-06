/** Pure pager math shared by GesturePager (UI thread) and GelNav. Worklets so both run on the UI thread. */

export const PAGER_FAIL_RIGHT_PX = 6;
export const PAGER_ACTIVE_PX = 10;
export const PAGER_UNREACHABLE_PX = 1e5;
/** How far the release velocity projects the settle target, in seconds. */
const FLING_PROJECTION_S = 0.12;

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
  const pagesPerSecond = -velocityX / pageWidth;
  return Math.round(clampPage(progress + pagesPerSecond * FLING_PROJECTION_S, last));
}

/** One page settles in 220ms; a jump of four or more takes 320ms. Reduced motion jumps. */
export function settleDuration(pages: number, reduced: boolean): number {
  "worklet";
  if (reduced) return 0;
  const extra = Math.min(3, Math.max(0, Math.abs(pages) - 1)) / 3;
  return 220 + 100 * extra;
}

/**
 * Right edge of the pan's horizontal fail range. At page 0 a rightward pan fails before it can
 * activate, so the enclosing card swipe claims it with no pager rubber-band. Elsewhere it never fails.
 */
export function failRightOffset(progress: number): number {
  "worklet";
  return progress <= 0.001 ? PAGER_FAIL_RIGHT_PX : PAGER_UNREACHABLE_PX;
}
