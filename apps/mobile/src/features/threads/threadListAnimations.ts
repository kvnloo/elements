import { Platform } from "react-native";
import { LinearTransition, ReduceMotion } from "react-native-reanimated";

/**
 * Row layout transition for thread lists. Android passes `undefined`: registering a Reanimated
 * layout transition on every mounted row costs RenderThread sync time while scrolling a populated
 * Home (R12b-L2), and the list items there do not need an animated reflow.
 */
export const THREAD_LIST_ROW_LAYOUT =
  Platform.OS === "android"
    ? undefined
    : LinearTransition.duration(180).reduceMotion(ReduceMotion.System);
