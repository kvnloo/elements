import {
  Children,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { z0Haptics } from "../gestures/z0Haptics";
import {
  PAGER_ACTIVE_PX,
  clampPage,
  dragProgress,
  PAGER_UNREACHABLE_PX,
  failRightOffset,
  settleDuration,
  settleTarget,
} from "./pagerMotion";

export interface GesturePagerRef {
  setPage(index: number): void;
}

/**
 * Pure Reanimated pager. One UI-thread path: the pan writes `progress` and the track reads it, with
 * no JS per frame and no pager-view dependency. Pass a shared `progress` so GelNav's pill follows
 * the finger 1:1. Page 0 fails rightward pans (no rubber-band) so the card swipe can claim them.
 */
export const GesturePager = forwardRef<
  GesturePagerRef,
  {
    readonly children: ReactNode;
    readonly pageWidth: number;
    readonly page: number;
    readonly progress?: SharedValue<number>;
    readonly style?: StyleProp<ViewStyle>;
    readonly onPageSelected?: (index: number) => void;
  }
>(function GesturePager(
  { children, pageWidth, page, progress: external, style, onPageSelected },
  ref,
) {
  const pages = Children.toArray(children);
  const last = Math.max(0, pages.length - 1);
  const internal = useSharedValue(page);
  const progress = external ?? internal;
  const start = useSharedValue(0);
  const reduced = useReducedMotion();
  const selected = useRef(page);
  const [visited, setVisited] = useState(() => new Set([page]));

  const completed = (index: number) => {
    if (index !== selected.current) z0Haptics.detent(reduced);
    selected.current = index;
    setVisited((previous) => (previous.has(index) ? previous : new Set([...previous, index])));
    onPageSelected?.(index);
  };

  const move = (target: number) => {
    "worklet";
    cancelAnimation(progress);
    const index = clampPage(target, last);
    const duration = settleDuration(index - progress.get(), reduced);
    progress.set(
      withTiming(index, { duration, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) runOnJS(completed)(index);
      }),
    );
  };

  useImperativeHandle(ref, () => ({ setPage: (index) => move(index) }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a controlled page prop drives a UI-thread animation.
  useEffect(() => {
    if (page !== selected.current) move(page);
  }, [page]);

  const failRight = useDerivedValue(() => failRightOffset(progress.get()));
  const dragging = useSharedValue(false);
  const pan = usePanGesture({
    activeOffsetX: [-PAGER_ACTIVE_PX, PAGER_ACTIVE_PX],
    failOffsetX: [-PAGER_UNREACHABLE_PX, failRight],
    failOffsetY: [-14, 14],
    onBegin: () => {
      cancelAnimation(progress);
      start.set(progress.get());
    },
    onActivate: () => dragging.set(true),
    onUpdate: (e) => progress.set(dragProgress(start.get(), e.translationX, pageWidth, last)),
    onDeactivate: (e) => {
      dragging.set(false);
      move(settleTarget(progress.get(), e.velocityX, pageWidth, last));
    },
    // A touch that froze a settle without ever activating still lands on a page.
    onFinalize: () => {
      if (!dragging.get()) move(Math.round(progress.get()));
    },
  });

  const track = useAnimatedStyle(() => ({
    transform: [{ translateX: -progress.get() * pageWidth }],
  }));
  return (
    <GestureDetector gesture={pan}>
      <View style={[style, { overflow: "hidden" }]} testID="z0-gesture-pager">
        <Animated.View
          style={[{ flex: 1, flexDirection: "row", width: pageWidth * pages.length }, track]}
        >
          {pages.map((child, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- pages are positional and never reorder.
            <View key={index} style={{ width: pageWidth, flex: 1 }}>
              {visited.has(index) ? child : null}
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
});
