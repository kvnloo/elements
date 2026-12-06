import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

/**
 * Suppresses accidental child Pressable taps while `GesturePager` is actively dragging or just
 * released a horizontal swipe. Reset on the next pointer begin.
 */
export const PagerGestureContext = createContext<SharedValue<boolean> | null>(null);
