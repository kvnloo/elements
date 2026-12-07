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
