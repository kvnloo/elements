import { LinearTransition, ReduceMotion } from "react-native-reanimated";

export const THREAD_LIST_ROW_LAYOUT = LinearTransition.duration(180).reduceMotion(
  ReduceMotion.System,
);

/**
 * Row layout transition for thread lists. Android passes `undefined`: any `itemLayoutAnimation`
 * makes LegendList set `shouldAvoidAssignedContainerReuse`, which stops distance-based container
 * recycling, so mounted rows (and their views) only grow while scrolling (R15).
 */
export function threadListItemLayoutAnimation(platformOs: string) {
  return platformOs === "android" ? undefined : THREAD_LIST_ROW_LAYOUT;
}

/** Whether thread list rows move through a list layout transition (see above). */
export function threadListAnimatesLayout(platformOs: string): boolean {
  return threadListItemLayoutAnimation(platformOs) !== undefined;
}
