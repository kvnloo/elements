import { Easing, ReduceMotion, withTiming, type SharedValue } from "react-native-reanimated";

/** Panes can open and close together; matching duration and easing prevents the center pane from wobbling. */
export const WORKSPACE_PANE_TIMING = {
  duration: 260,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;

/**
 * Moves a pane shared value to its target. A value already at its target stays put: Reanimated
 * otherwise runs a full-duration no-op timing that commits the shadow tree every frame, which on a
 * cold launch is a burst of frames after Home's first paint with nothing to show for it.
 */
export function movePaneTo(value: SharedValue<number>, target: number): void {
  if (value.get() === target) return;
  value.set(withTiming(target, WORKSPACE_PANE_TIMING));
}
