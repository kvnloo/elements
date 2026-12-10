import { resolveOneUiScrollState } from "@t3tools/z0-gestures/one-ui-pull-header";
import { useRef } from "react";
import type { GestureResponderEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

/**
 * Drives the One UI reach header from the Home list. Android lists never report negative offsets,
 * so pulling down at the top is detected from finger travel; scrolling down into the top also
 * expands. Scroll-up collapse and tap toggle stay handled by the pure resolver + header itself.
 */
export function useOneUiScrollExpand(
  expanded: boolean,
  setExpanded: (next: boolean) => void,
  enabled: boolean,
) {
  const offsetRef = useRef(0);
  const prevOffsetRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const dragDownRef = useRef(0);

  const apply = (dragging: boolean) => {
    const next = resolveOneUiScrollState({
      offsetY: offsetRef.current,
      prevOffsetY: prevOffsetRef.current,
      dragging,
      dragDownDeltaDp: dragDownRef.current,
      currentlyExpanded: expanded,
    });
    if (next !== expanded) setExpanded(next);
  };

  return {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!enabled) return;
      prevOffsetRef.current = offsetRef.current;
      offsetRef.current = event.nativeEvent.contentOffset.y;
      apply(touchStartYRef.current !== null);
    },
    onTouchStart: (event: GestureResponderEvent) => {
      touchStartYRef.current = event.nativeEvent.pageY;
      dragDownRef.current = 0;
    },
    onTouchMove: (event: GestureResponderEvent) => {
      if (!enabled || touchStartYRef.current === null) return;
      dragDownRef.current = event.nativeEvent.pageY - touchStartYRef.current;
      prevOffsetRef.current = offsetRef.current;
      apply(true);
    },
    onPanDown: (translationY: number) => {
      if (!enabled) return;
      dragDownRef.current = translationY;
      prevOffsetRef.current = offsetRef.current;
      apply(true);
    },
    onPanEnd: () => {
      dragDownRef.current = 0;
    },
    onTouchEnd: () => {
      touchStartYRef.current = null;
      dragDownRef.current = 0;
    },
  };
}
