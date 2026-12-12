const COMPACT_EDITOR_SLOT_INSET = 4;

/**
 * Places the floating editor over its slot. Layout x is measured from the left,
 * but React Native swaps left and right styles in RTL, so the insets trade places.
 */
export function compactEditorInsets(input: {
  readonly slotX: number;
  readonly slotWidth: number;
  readonly rowWidth: number;
  readonly isRTL: boolean;
}): { left: number; right: number } {
  "worklet";
  const fromLeft = input.slotX + COMPACT_EDITOR_SLOT_INSET;
  const fromRight = input.rowWidth - input.slotX - input.slotWidth + COMPACT_EDITOR_SLOT_INSET;
  return input.isRTL ? { left: fromRight, right: fromLeft } : { left: fromLeft, right: fromRight };
}

// Before the compact slot is measured the editor sits this far off the row, hidden and untappable.
export const PRE_LAYOUT_PARK = 10_000;

/**
 * Where the floating editor draws for a given expansion `progress`. The compact slot and its
 * row are unknown until both have laid out (a child's onLayout can land a frame before its
 * parent's). Until then the editor would span the whole row, over the + button, and still take
 * its taps while hidden, so it is parked off the row instead.
 */
export function compactEditorFrame(input: {
  readonly slotX: number;
  readonly slotWidth: number;
  readonly rowWidth: number;
  readonly isRTL: boolean;
  readonly isExpanded: boolean;
  readonly progress: number;
  readonly compactBottom: number;
  readonly expandedInset: number;
}): { opacity: number; top: number; left: number; right: number } {
  "worklet";
  const top = input.compactBottom * (1 - input.progress);
  const measured = input.isExpanded || (input.slotWidth > 0 && input.rowWidth > 0);
  if (!measured) return { opacity: 0, top, left: -PRE_LAYOUT_PARK, right: PRE_LAYOUT_PARK };
  const insets = compactEditorInsets(input);
  return {
    opacity: 1,
    top,
    left: insets.left + (input.expandedInset - insets.left) * input.progress,
    // Snapping the far edge keeps the line from rewrapping while the near edge moves.
    right: input.isExpanded ? input.expandedInset : insets.right,
  };
}
