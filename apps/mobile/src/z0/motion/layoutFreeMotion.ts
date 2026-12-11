/**
 * Pure, worklet-safe style math for z0 animations that must stay GPU-only (A2 motion budget:
 * animated styles may change `transform` / `opacity` / colors, never layout properties such as
 * `width`, `height` or `padding*`). Kept free of React Native imports so unit tests can assert
 * the exact keys each animated style produces.
 */

/** Gap between the swipe origin and the first revealed underlay pixel (dp). */
export const SWIPE_UNDERLAY_LEAD_DP = 6;
/** Horizontal inset of the underlay inside the swipe clip: `left: 2` + `right: 2` (dp). */
export const SWIPE_UNDERLAY_INSET_DP = 4;

/** Visible underlay width for a card dragged `x` dp: the value the old `width` style animated. */
export function swipeReveal(x: number): number {
  "worklet";
  return Math.max(0, x - SWIPE_UNDERLAY_LEAD_DP);
}

/**
 * Horizontal offset of a full-width underlay so that exactly `swipeReveal(x)` dp of it shows
 * inside the clip. Right-handed reveals from the left edge, left-handed mirrors from the right.
 */
export function swipeUnderlayShift(x: number, cardWidth: number, isLeft: boolean): number {
  "worklet";
  const travel = swipeReveal(x) - Math.max(0, cardWidth - SWIPE_UNDERLAY_INSET_DP);
  return isLeft ? -travel : travel;
}

/** Style fragment (no color) for the swipe underlay window. */
export function swipeUnderlayWindowStyle(
  x: number,
  cardWidth: number,
  isLeft: boolean,
  opacity: number,
) {
  "worklet";
  return { opacity, transform: [{ translateX: swipeUnderlayShift(x, cardWidth, isLeft) }] };
}

/** Counter-translation that pins the action row to the revealed edge while the window slides. */
export function swipeUnderlayContentStyle(x: number, cardWidth: number, isLeft: boolean) {
  "worklet";
  return { transform: [{ translateX: -swipeUnderlayShift(x, cardWidth, isLeft) }] };
}

/** One UI pull header: slide the reach panel in from above instead of animating `height`. */
export function pullHeaderPanelStyle(progress: number, maxExpandDp: number, opacity: number) {
  "worklet";
  return { opacity, transform: [{ translateY: (progress - 1) * maxExpandDp }] };
}

/**
 * Keyboard dock: the safe-area pad shrinks as the IME covers it. Instead of animating
 * `paddingBottom`, keep the pad static and translate down by the pad that would have vanished.
 */
export function keyboardDockStyle(keyboardHeight: number, progress: number, pad: number) {
  "worklet";
  return { transform: [{ translateY: keyboardHeight + pad * progress }] };
}
