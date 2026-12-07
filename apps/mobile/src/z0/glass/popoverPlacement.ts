/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */

export interface PopoverRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const POPOVER_MENU_WIDTH = 188;
export const POPOVER_ROW_HEIGHT = 48;
export const POPOVER_TAIL = 10;
export const POPOVER_GAP = 8;
export const POPOVER_EDGE = 12;

/** Pure placement: opens above the trigger when it sits in the lower half, else below. */
export function placePopover(
  anchor: PopoverRect,
  window: { readonly width: number; readonly height: number },
  itemCount: number,
  options?: { readonly width?: number; readonly thumbSide?: "left" | "right" },
): {
  left: number;
  top: number;
  above: boolean;
  tailLeft: number;
  height: number;
  width: number;
} {
  const width = Math.min(
    options?.width ?? POPOVER_MENU_WIDTH,
    Math.max(160, window.width - POPOVER_EDGE * 2),
  );
  const maxHeight = Math.max(POPOVER_ROW_HEIGHT + 8, Math.floor(window.height * 0.56));
  const height = Math.min(itemCount * POPOVER_ROW_HEIGHT + 8, maxHeight);
  const above = anchor.y + anchor.height / 2 > window.height / 2;
  const centerX = anchor.x + anchor.width / 2;
  const preferredLeft =
    options?.thumbSide === "left"
      ? anchor.x
      : options?.thumbSide === "right"
        ? anchor.x + anchor.width - width
        : centerX - width / 2;
  const left = Math.min(Math.max(preferredLeft, POPOVER_EDGE), window.width - width - POPOVER_EDGE);
  const rawTop = above
    ? anchor.y - POPOVER_GAP - POPOVER_TAIL - height
    : anchor.y + anchor.height + POPOVER_GAP + POPOVER_TAIL;
  const top = Math.min(
    Math.max(rawTop, POPOVER_EDGE),
    Math.max(POPOVER_EDGE, window.height - height - POPOVER_EDGE),
  );
  const tailLeft = Math.min(
    Math.max(centerX - left - POPOVER_TAIL, 16),
    width - 16 - POPOVER_TAIL * 2,
  );
  return { left, top, above, tailLeft, height, width };
}
