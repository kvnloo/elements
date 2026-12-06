import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import Animated, {
  ReduceMotion,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { Z0LIVE_ENABLED } from "../flag";
import { criticalProgress } from "../nav/pagerMotion";
import {
  MORPH_FADE_MS,
  ThreadWindowCloseContext,
  consumeThreadMorphOrigin,
  morphDuration,
  morphFrame,
  morphFrom,
} from "./threadWindowMorph";

/**
 * Dash-inspired UI-thread open/close morph for the compact Thread window.
 * Keeps `ThreadScreenHost` isolated from top-level Reanimated imports in non-Metro unit tests.
 */
export function ThreadWindowMorphFrame(props: {
  readonly android: boolean;
  readonly children: ReactNode;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const enabled = Z0LIVE_ENABLED && props.android && !layout.usesSplitView;
  if (!enabled) {
    return (
      <ThreadWindowCloseContext value={null}>
        <View className="flex-1 bg-screen android:bg-header">{props.children}</View>
      </ThreadWindowCloseContext>
    );
  }
  return <AnimatedMorphShell>{props.children}</AnimatedMorphShell>;
}

function AnimatedMorphShell({ children }: { readonly children: ReactNode }) {
  const { height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [origin] = useState(() => consumeThreadMorphOrigin());
  const from = useMemo(() => morphFrom(origin, height), [origin, height]);
  const progress = useSharedValue(0);
  const [settling, setSettling] = useState(true);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the mount UI-thread open morph from the tapped row origin.
  useEffect(() => {
    const duration = reduced ? MORPH_FADE_MS : morphDuration(from.translateY, height);
    progress.set(
      withTiming(
        1,
        {
          duration,
          reduceMotion: ReduceMotion.Never,
          ...(reduced ? {} : { easing: criticalProgress }),
        },
        (done) => {
          if (done) runOnJS(setSettling)(false);
        },
      ),
    );
    return () => {
      cancelAnimation(progress);
      if (closeTimerRef.current !== undefined) clearTimeout(closeTimerRef.current);
    };
  }, [from, height, progress, reduced]);

  const style = useAnimatedStyle(() => morphFrame(progress.get(), from, reduced));

  const close = useCallback(
    (done: () => void) => {
      if (closingRef.current) return;
      closingRef.current = true;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (closeTimerRef.current !== undefined) {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = undefined;
        }
        done();
      };
      setSettling(true);
      closeTimerRef.current = setTimeout(finish, MORPH_FADE_MS + 60);
      progress.set(
        withTiming(
          0,
          {
            duration: MORPH_FADE_MS,
            reduceMotion: ReduceMotion.Never,
          },
          () => {
            runOnJS(finish)();
          },
        ),
      );
    },
    [progress],
  );

  return (
    <ThreadWindowCloseContext value={close}>
      <View className="flex-1 bg-screen android:bg-header">
        <Animated.View style={[{ flex: 1 }, style]} renderToHardwareTextureAndroid={settling}>
          {children}
        </Animated.View>
      </View>
    </ThreadWindowCloseContext>
  );
}
