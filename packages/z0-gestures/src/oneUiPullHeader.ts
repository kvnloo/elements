export const ONE_UI_MAX_EXPAND_DP = 176;
export const ONE_UI_EXPAND_THRESHOLD_DP = 52;
export const ONE_UI_COLLAPSE_SCROLL_DP = 28;

export interface OneUiPullInput {
  readonly scrollY: number;
  readonly dragDownDeltaDp: number;
  readonly currentlyExpanded: boolean;
}

/**
 * Resolves Samsung One UI / Apple pull-down reach expansion: pulling down past the top edge
 * expands the viewing area so Row #1 drops comfortably into one-handed thumb reach.
 */
export function resolveOneUiPullState(input: OneUiPullInput): boolean {
  if (input.scrollY > ONE_UI_COLLAPSE_SCROLL_DP) return false;
  if (input.dragDownDeltaDp >= ONE_UI_EXPAND_THRESHOLD_DP && input.scrollY <= 4) {
    return true;
  }
  if (input.dragDownDeltaDp <= -ONE_UI_COLLAPSE_SCROLL_DP) {
    return false;
  }
  return input.currentlyExpanded;
}

/** Maps a 0..1 spring progress value to the expandable viewing area height in DIP. */
export function computeOneUiExpandHeight(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  const clamped = Math.max(0, Math.min(1, progress));
  return Math.round(clamped * ONE_UI_MAX_EXPAND_DP);
}

export const ONE_UI_TOP_EPSILON_DP = 4;

export interface OneUiScrollInput {
  /** Current list content offset (Android never reports negative offsets). */
  readonly offsetY: number;
  /** Previous scroll event's offset; used to know the list arrived at the top by scrolling down. */
  readonly prevOffsetY: number;
  /** True while a finger is dragging the list (not during fling/momentum). */
  readonly dragging: boolean;
  /** Finger travel downward since touch start, in dp (negative when moving up). */
  readonly dragDownDeltaDp: number;
  readonly currentlyExpanded: boolean;
}

/**
 * Scroll-driven reach header state. Scrolling down (finger pulling down) into the top of the list,
 * or continuing to pull while already at the top, expands the header; scrolling up past the collapse
 * threshold collapses it; otherwise the current state (e.g. a tap toggle) is preserved.
 */
export function resolveOneUiScrollState(input: OneUiScrollInput): boolean {
  if (input.offsetY > ONE_UI_COLLAPSE_SCROLL_DP) return false;
  const atTop = input.offsetY <= ONE_UI_TOP_EPSILON_DP;
  if (atTop && input.dragging) {
    const arrivedScrollingDown = input.prevOffsetY > input.offsetY;
    if (arrivedScrollingDown || input.dragDownDeltaDp >= ONE_UI_EXPAND_THRESHOLD_DP) return true;
  }
  return input.currentlyExpanded;
}
