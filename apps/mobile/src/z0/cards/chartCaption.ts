import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

/**
 * Caption under a feed Chart card. A bare unit ("k") reads as a stray glyph under the bars,
 * most visibly at 2.0x font scale, so the unit always carries the same "Values in" context as
 * the OpenUI bar chart. Empty or blank units render no caption.
 */
export const chartCaption = (
  unit: string | undefined,
  resolve: MessageResolver = m,
): string | null => {
  const trimmed = unit?.trim() ?? "";
  return trimmed.length === 0 ? null : resolve(msg`Values in ${{ unit: trimmed }}`);
};
