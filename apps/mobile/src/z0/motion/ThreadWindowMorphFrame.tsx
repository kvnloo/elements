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
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { Z0LIVE_ENABLED } from "../flag";
import { criticalProgress } from "../nav/pagerMotion";
import { threadMorphDrives } from "../nav/routeTransition";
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
  const glass = useAppearancePreferences().glassRootColor !== undefined;
  const enabled = threadMorphDrives({
    android: props.android,
    z0live: Z0LIVE_ENABLED,
    usesSplitView: layout.usesSplitView,
  });
  if (!enabled) {
    return (
      <ThreadWindowCloseContext value={null}>
        <View className={glass ? "flex-1" : "flex-1 bg-screen android:bg-header"}>
          {props.children}
        </View>
      </ThreadWindowCloseContext>
    );
  }
  return <AnimatedMorphShell glass={glass}>{props.children}</AnimatedMorphShell>;
}

function AnimatedMorphShell({
  glass,
  children,
}: {
  readonly glass: boolean;
  readonly children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const [initialHeight] = useState(height);
  const reduced = useReducedMotion();
  const [origin] = useState(() => consumeThreadMorphOrigin());
  const from = useMemo(() => morphFrom(origin, initialHeight), [origin, initialHeight]);
  const progress = useSharedValue(0);
  const didOpenRef = useRef(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the UI-thread open morph once on mount so IME height changes never replay it.
  useEffect(() => {
    if (didOpenRef.current) return;
    didOpenRef.current = true;
    const duration = reduced ? MORPH_FADE_MS : morphDuration(from.translateY, initialHeight);
    progress.set(
      withTiming(1, {
        duration,
        reduceMotion: ReduceMotion.Never,
        ...(reduced ? {} : { easing: criticalProgress }),
      }),
    );
    return () => {
      cancelAnimation(progress);
      if (closeTimerRef.current !== undefined) clearTimeout(closeTimerRef.current);
    };
  }, [from, initialHeight, progress, reduced]);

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
      <View className={glass ? "flex-1" : "flex-1 bg-screen android:bg-header"}>
        <Animated.View style={[{ flex: 1 }, style]}>{children}</Animated.View>
      </View>
    </ThreadWindowCloseContext>
  );
}
