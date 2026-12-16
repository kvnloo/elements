/**
 * Caption under a feed Chart card. A bare unit ("k") reads as a stray glyph under the bars,
 * most visibly at 2.0x font scale, so the unit always carries the same "Values in" context as
 * the OpenUI bar chart. Empty or blank units render no caption.
 */
export const chartCaption = (unit: string | undefined): string | null => {
  const trimmed = unit?.trim() ?? "";
  return trimmed.length === 0 ? null : `Values in ${trimmed}`;
};
