import {
  adaptiveSwipeGeometry,
  arbitrateCardSwipe,
  commitAction,
  nextDetent,
  type SwipeDetent,
} from "@t3tools/z0-gestures/swipe-detents";

/**
 * Settle and Snooze are always a RIGHTWARD drag, whichever hand the user holds the phone in
 * (no left-handed mirror; Archive lives in the radial wheel). The card claims a
 * rightward pan past 14dp and fails a leftward one past 10dp, so a leftward drag never moves it.
 */
export const CARD_SWIPE_ACTIVE_OFFSET_X: [number, number] = [-1e5, 14];
export const CARD_SWIPE_FAIL_OFFSET_X: [number, number] = [-10, 1e5];
export const CARD_SWIPE_FAIL_OFFSET_Y: [number, number] = [-12, 12];

/** Whether the card's pan activates at this horizontal offset (mirrors the RNGH offsets above). */
export function cardSwipeClaims(translationX: number): boolean {
  "worklet";
  if (translationX <= CARD_SWIPE_FAIL_OFFSET_X[0]) return false;
  return translationX >= CARD_SWIPE_ACTIVE_OFFSET_X[1];
}

export type CardSwipeRelease = "snooze" | "settle" | "cancel";

/**
 * What releasing a drag does, replayed sample by sample through the same detent machine the
 * gesture runs. Pure, so the direction rules are pinned without a gesture runtime.
 */
export function resolveCardSwipeRelease(input: {
  readonly startX: number;
  readonly path: ReadonlyArray<number>;
  readonly velocityX: number;
  readonly cardWidth: number;
  readonly screenWidth: number;
  readonly canSnooze: boolean;
}): CardSwipeRelease {
  const last = input.path.at(-1) ?? 0;
  if (!input.path.some(cardSwipeClaims)) return "cancel";
  if (arbitrateCardSwipe({ x: input.startX }, { dx: 0, dy: 0 }) === "yield") return "cancel";
  const geom = adaptiveSwipeGeometry(input.cardWidth, input.startX, input.screenWidth);
  let detent: SwipeDetent = "none";
  for (const dx of input.path) {
    detent = nextDetent(detent, dx, geom);
    if (detent === "snooze" && !input.canSnooze) detent = "none";
  }
  const action = commitAction(detent, input.velocityX, last, geom);
  return action === "snooze" && !input.canSnooze ? "cancel" : action;
}

export type RowSwipeMode = "legacy" | "detents" | "menu-only";

/**
 * Every thread row host uses the Dash-style rightward card swipe (short = Snooze, long = Settle);
 * no host keeps the 2-button left reveal. Screen readers reach the same actions from the menu.
 * `legacy` stays in the type for the pending-draft row, which still swipes left to Discard.
 */
export function rowSwipeMode(input: {
  readonly page: { readonly onFirstPage: boolean } | null;
  readonly screenReader: boolean;
}): RowSwipeMode {
  if (input.screenReader) return "menu-only";
  return input.page === null || input.page.onFirstPage ? "detents" : "menu-only";
}
