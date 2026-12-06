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
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { z0Haptics } from "../gestures/z0Haptics";
import { PagerGestureContext } from "./pagerGestureContext";
import {
  PAGER_ACTIVE_PX,
  PAGER_FAIL_RIGHT_PX,
  PAGER_UNREACHABLE_PX,
  clampPage,
  dragProgress,
  navDuration,
  navProgress,
  settleTarget,
} from "./pagerMotion";

export interface GesturePagerRef {
  setPage(index: number): void;
}

/**
 * Pure Reanimated pager (ported from Dash `MainPager` motion): one UI-thread path where the pan
 * writes `progress`, `GelNav`'s pill tracks it 1:1, and releases use velocity-matched Hermite
 * settle timing. On page 0 rightward drags fail immediately so `ThreadCardSwipe` claims them with
 * zero contention.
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
  const swiping = useSharedValue(false);
  const reduced = useReducedMotion();
  const selected = useRef(page);
  const [visited, setVisited] = useState(() => new Set([page]));

  const completed = (index: number) => {
    if (index !== selected.current) z0Haptics.detent(reduced);
    selected.current = index;
    setVisited((previous) => (previous.has(index) ? previous : new Set([...previous, index])));
    onPageSelected?.(index);
  };

  const move = (target: number, velocity = 0) => {
    "worklet";
    cancelAnimation(progress);
    const index = clampPage(target, last);
    const distance = index - progress.get();
    if (Math.abs(distance) < 0.0005) {
      progress.set(index);
      return;
    }
    const duration = navDuration(distance, velocity, reduced);
    progress.set(
      withTiming(
        index,
        {
          duration,
          reduceMotion: ReduceMotion.Never,
          easing: (t: number) => {
            "worklet";
            return navProgress(t, distance, velocity, duration);
          },
        },
        (finished) => {
          if (finished) runOnJS(completed)(index);
        },
      ),
    );
  };

  useImperativeHandle(ref, () => ({ setPage: (index) => move(index, 0) }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a controlled page prop drives a UI-thread animation.
  useEffect(() => {
    if (page !== selected.current) move(page, 0);
  }, [page]);

  const pan = usePanGesture({
    // Plain numbers (never DerivedValues) keep RNGH pan state deterministic across pages:
    // page 0 fails rightward pans immediately so ThreadCardSwipe can activate without fighting.
    activeOffsetX:
      page === 0 ? [-PAGER_ACTIVE_PX, PAGER_UNREACHABLE_PX] : [-PAGER_ACTIVE_PX, PAGER_ACTIVE_PX],
    failOffsetX: page === 0 ? [-PAGER_UNREACHABLE_PX, PAGER_FAIL_RIGHT_PX] : undefined,
    failOffsetY: [-14, 14],
    onBegin: () => {
      swiping.set(false);
      cancelAnimation(progress);
      start.set(progress.get());
    },
    onActivate: () => swiping.set(true),
    onUpdate: (e) => progress.set(dragProgress(start.get(), e.translationX, pageWidth, last)),
    onDeactivate: (e) => {
      const velocity = pageWidth > 0 ? -e.velocityX / pageWidth : 0;
      move(settleTarget(progress.get(), e.velocityX, pageWidth, last), velocity);
    },
    onFinalize: () => {
      // Clear swiping on idle finalize without canceling a legitimate settle launched in onDeactivate.
      if (!swiping.get() && Math.abs(progress.get() - Math.round(progress.get())) > 0.001) {
        move(Math.round(progress.get()), 0);
      }
    },
  });

  const track = useAnimatedStyle(() => ({
    transform: [{ translateX: -progress.get() * pageWidth }],
  }));
  return (
    <PagerGestureContext.Provider value={swiping}>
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
    </PagerGestureContext.Provider>
  );
});
