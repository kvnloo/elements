export interface FabScrollState {
  readonly anchor: number;
  readonly expanded: boolean;
}

export function updateFabScroll(
  state: FabScrollState,
  offset: number,
  maxOffset: number,
): FabScrollState {
  const y = Math.max(0, Math.min(offset, Math.max(0, maxOffset)));
  if (y <= 8) return { anchor: y, expanded: true };
  const anchor = state.expanded ? Math.min(state.anchor, y) : Math.max(state.anchor, y);
  if (Math.abs(y - anchor) >= 12) return { anchor: y, expanded: !state.expanded };
  // Unchanged on most frames: return the same object instead of allocating one per scroll event.
  return anchor === state.anchor ? state : { anchor, expanded: state.expanded };
}
