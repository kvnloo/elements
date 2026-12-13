/**
 * Theme tile rail layout vs. system font scale. At 4 columns a tile is ~85dp wide; at fontScale 2.0
 * the label glyphs double and "Ocean"/"Ember" ellipsize (R44 z0-judge P2). Fewer, wider columns plus a
 * two-line label keep every name legible; touch targets only ever grow.
 */
export const THEME_TILE_MIN_HEIGHT_DP = 72;
export const THEME_TILE_MAX_LABEL_LINES = 2;

/** Columns per row: 4 up to 1.15x, 3 up to 1.6x, 2 beyond (the 2.0x case). */
export function themeTileColumns(fontScale: number): 2 | 3 | 4 {
  if (!Number.isFinite(fontScale) || fontScale <= 1.15) return 4;
  return fontScale <= 1.6 ? 3 : 2;
}

/** `flex-basis` percent leaving room for the 4dp row gap so exactly `columns` tiles fit per row. */
export function themeTileBasisPercent(columns: number): `${number}%` {
  return `${Math.floor(100 / columns) - 3}%`;
}
