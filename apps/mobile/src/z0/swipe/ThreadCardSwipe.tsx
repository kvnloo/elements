import {
  adaptiveSwipeGeometry,
  arbitrateCardSwipe,
  commitAction,
  detentHaptic,
  nextDetent,
  trackOffset,
  type DetentHaptic,
  type SwipeDetent,
  type SwipeGeometry,
} from "@t3tools/z0-gestures/swipe-detents";
import { use, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { SwipeableScrollGateContext } from "../../features/home/thread-swipe-actions";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { criticalProgress } from "../nav/pagerMotion";

/** Cross-fade between the snooze clock and the settle check. */
const MORPH_MS = 120;
const RETURN_MS = 160;
const ICON_SIZE = 22;
const ICON_INSET = 20;
const FAIL_OFFSET_X: [number, number] = [-10, 1e5];
const FAIL_OFFSET_Y: [number, number] = [-12, 12];

export type SwipeCommit = "snooze" | "settle";

/** TalkBack and VoiceOver users reach the same actions through the row's long-press menu. */
export function useScreenReaderEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the OS screen reader setting, which has no React source.
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (live) setEnabled(value);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setEnabled);
    return () => {
      live = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}

function fireHaptic(kind: DetentHaptic) {
  if (kind === "medium") z0Haptics.confirm();
  else if (kind === "light") z0Haptics.detent();
  else z0Haptics.tick();
}

/**
 * Two-detent card swipe: a short drag arms Snooze, a long one arms Settle, and release commits the
 * armed detent. Underlay colors adapt cleanly to the active theme, leftward/vertical drags fail
 * promptly to `GesturePager` and the scrolling list, and momentum vertical scrolling locks swipes
 * out via `SwipeableScrollGateContext`.
 */
export function ThreadCardSwipe({
  children,
  canSnooze,
  onCommit,
}: {
  readonly children: ReactNode;
  readonly canSnooze: boolean;
  readonly onCommit: (action: SwipeCommit) => void;
}) {
  const scrollGateEnabled = use(SwipeableScrollGateContext);
  const { width: screenWidth } = useWindowDimensions();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const fallbackSurface = dark ? "#151611" : "#ffffff";
  const snoozeAccent = flattenThemeColor(theme["--color-primary"], fallbackSurface);
  const settleAccent = flattenThemeColor(
    theme["--color-update-foreground"] || snoozeAccent,
    fallbackSurface,
  );
  const snoozeWash = themeColorWithAlpha(snoozeAccent, 0.22);
  const settleWash = themeColorWithAlpha(settleAccent, 0.24);

  const x = useSharedValue(0);
  const detent = useSharedValue<SwipeDetent>("none");
  const blocked = useSharedValue(false);
  const cardWidth = useSharedValue(0);
  const swipeGeom = useSharedValue<SwipeGeometry | undefined>(undefined);
  /** 0 = snooze clock, 1 = settle check. */
  const mix = useSharedValue(0);

  const pan = usePanGesture({
    enabled: scrollGateEnabled,
    // Rightward only past 14dp; leftward drags immediately yield to GesturePager and vertical drags to scroll.
    activeOffsetX: [-1e5, 14],
    failOffsetX: FAIL_OFFSET_X,
    failOffsetY: FAIL_OFFSET_Y,
    onBegin: (event) => {
      const width = cardWidth.get() > 0 ? cardWidth.get() : screenWidth;
      swipeGeom.set(adaptiveSwipeGeometry(width, event.absoluteX, screenWidth));
      blocked.set(arbitrateCardSwipe({ x: event.absoluteX }, { dx: 0, dy: 0 }) === "yield");
    },
    onUpdate: (event) => {
      if (blocked.get()) return;
      const geom = swipeGeom.get();
      const previous = detent.get();
      let next = nextDetent(previous, event.translationX, geom);
      if (next === "snooze" && !canSnooze) next = "none";
      if (next !== previous) {
        detent.set(next);
        const haptic = detentHaptic(previous, next);
        if (haptic) runOnJS(fireHaptic)(haptic);
        mix.set(withTiming(next === "settle" ? 1 : 0, { duration: MORPH_MS }));
      }
      x.set(trackOffset(event.translationX, geom));
    },
    onDeactivate: (event) => {
      const geom = swipeGeom.get();
      let action = blocked.get()
        ? "cancel"
        : commitAction(detent.get(), event.velocityX, event.translationX, geom);
      if (event.canceled || (action === "snooze" && !canSnooze)) action = "cancel";
      detent.set("none");
      x.set(withTiming(0, { duration: RETURN_MS, easing: criticalProgress }));
      mix.set(withTiming(0, { duration: MORPH_MS }));
      if (action !== "cancel") runOnJS(onCommit)(action);
    },
  });

  const card = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const underlay = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(mix.get(), [0, 1], [snoozeWash, settleWash]),
    opacity: interpolate(x.get(), [0, 12], [0, 1], Extrapolation.CLAMP),
    width: x.get(),
  }));
  const clock = useAnimatedStyle(() => ({ opacity: 1 - mix.get() }));
  const check = useAnimatedStyle(() => ({ opacity: mix.get() }));

  return (
    <View
      onLayout={(event) => {
        const w = event.nativeEvent.layout.width;
        if (w > 0) cardWidth.set(w);
      }}
    >
      <Animated.View pointerEvents="none" style={[styles.underlay, underlay]}>
        <Animated.View style={[styles.icon, clock]}>
          <SymbolView name="clock" size={ICON_SIZE} tintColor={snoozeAccent} type="monochrome" />
        </Animated.View>
        <Animated.View style={[styles.icon, check]}>
          <SymbolView
            name="checkmark"
            size={ICON_SIZE}
            tintColor={settleAccent}
            type="monochrome"
          />
        </Animated.View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={card}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  underlay: {
    bottom: 0,
    left: 0,
    overflow: "hidden",
    position: "absolute",
    top: 0,
  },
  icon: {
    alignItems: "center",
    height: "100%",
    justifyContent: "center",
    left: ICON_INSET,
    position: "absolute",
    width: ICON_SIZE,
  },
});
