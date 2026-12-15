/** Above this system font scale the retime chips no longer fit beside the status text and Undo. */
export const RECEIPT_STACK_FONT_SCALE = 1.15;

/** 44dp renders as 43.81dp at 420dpi (2.625x pixel flooring); 45dp floors to 44.95dp (see MIN_TOUCH in openui/appCardInk). */
export const RECEIPT_TOUCH = 45;

export type ReceiptLayout = "inline" | "stacked";

/**
 * `inline`: status, retime chips and Undo share one row (compact, 0.65x/1.0x).
 * `stacked`: status and Undo stay on a header row and the chips wrap on their own full-width row,
 * so a large font scale cannot squeeze the chips into a one-character-per-line column.
 */
export function receiptLayout(fontScale: number, retimeCount: number): ReceiptLayout {
  return retimeCount > 0 && fontScale > RECEIPT_STACK_FONT_SCALE ? "stacked" : "inline";
}
