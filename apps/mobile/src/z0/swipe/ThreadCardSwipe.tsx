import { mirrorThumbOffset } from "@t3tools/z0-gestures/handedness";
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
import { useGT } from "gt-react-native";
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

import { swipeUnderlayContentStyle, swipeUnderlayWindowStyle } from "../motion/layoutFreeMotion";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SwipeableScrollGateContext } from "../../features/home/thread-swipe-actions";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { criticalProgress } from "../nav/pagerMotion";

/** Cross-fade between the snooze clock and the settle check. */
const MORPH_MS = 120;
const RETURN_MS = 160;
const ICON_SIZE = 18;
const ACTIVE_OFFSET_X_RIGHT: [number, number] = [-1e5, 14];
const ACTIVE_OFFSET_X_LEFT: [number, number] = [-14, 1e5];
const FAIL_OFFSET_X_RIGHT: [number, number] = [-10, 1e5];
const FAIL_OFFSET_X_LEFT: [number, number] = [-1e5, 10];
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
 * armed detent. Uses a rounded clipping frame and opaque-backed high-contrast action pills so
 * the swipe tray reads cleanly against live wallpapers without rectangular bleed.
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
  const gt = useGT();
  const handed = useZ0Handedness();
  const isLeft = handed.layout.isLeft;
  const scrollGateEnabled = use(SwipeableScrollGateContext);
  const { width: screenWidth } = useWindowDimensions();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const fallbackSurface = dark ? "#151611" : "#ffffff";
  const pillBase = flattenThemeColor(theme["--color-card-alt"], dark ? "#181a17" : "#f4f3ee");
  const snoozeAccent = flattenThemeColor(theme["--color-primary"], fallbackSurface);
  const settleAccent = flattenThemeColor(
    theme["--color-update-foreground"] || snoozeAccent,
    fallbackSurface,
  );
  const snoozeFill = flattenThemeColor(themeColorWithAlpha(snoozeAccent, 0.24), pillBase);
  const settleFill = flattenThemeColor(themeColorWithAlpha(settleAccent, 0.26), pillBase);
  const snoozeBorder = themeColorWithAlpha(snoozeAccent, 0.5);
  const settleBorder = themeColorWithAlpha(settleAccent, 0.55);

  const x = useSharedValue(0);
  const detent = useSharedValue<SwipeDetent>("none");
  const blocked = useSharedValue(false);
  const cardWidth = useSharedValue(0);
  const swipeGeom = useSharedValue<SwipeGeometry | undefined>(undefined);
  /** 0 = snooze clock, 1 = settle check. */
  const mix = useSharedValue(0);

  const pan = usePanGesture({
    enabled: scrollGateEnabled,
    // Right-handed claims rightward past 14dp; left-handed mirrors to leftward past 14dp.
    activeOffsetX: isLeft ? ACTIVE_OFFSET_X_LEFT : ACTIVE_OFFSET_X_RIGHT,
    failOffsetX: isLeft ? FAIL_OFFSET_X_LEFT : FAIL_OFFSET_X_RIGHT,
    failOffsetY: FAIL_OFFSET_Y,
    onBegin: (event) => {
      const width = cardWidth.get() > 0 ? cardWidth.get() : screenWidth;
      const effectiveStartX = isLeft ? screenWidth - event.absoluteX : event.absoluteX;
      swipeGeom.set(adaptiveSwipeGeometry(width, effectiveStartX, screenWidth));
      blocked.set(arbitrateCardSwipe({ x: effectiveStartX }, { dx: 0, dy: 0 }) === "yield");
    },
    onUpdate: (event) => {
      if (blocked.get()) return;
      const geom = swipeGeom.get();
      const previous = detent.get();
      const dx = mirrorThumbOffset(event.translationX, isLeft);
      let next = nextDetent(previous, dx, geom);
      if (next === "snooze" && !canSnooze) next = "none";
      if (next !== previous) {
        detent.set(next);
        const haptic = detentHaptic(previous, next);
        if (haptic) runOnJS(fireHaptic)(haptic);
        mix.set(withTiming(next === "settle" ? 1 : 0, { duration: MORPH_MS }));
      }
      x.set(trackOffset(dx, geom));
    },
    onDeactivate: (event) => {
      const geom = swipeGeom.get();
      const dx = mirrorThumbOffset(event.translationX, isLeft);
      const vx = mirrorThumbOffset(event.velocityX, isLeft);
      let action = blocked.get() ? "cancel" : commitAction(detent.get(), vx, dx, geom);
      if (event.canceled || (action === "snooze" && !canSnooze)) action = "cancel";
      detent.set("none");
      x.set(withTiming(0, { duration: RETURN_MS, easing: criticalProgress }));
      mix.set(withTiming(0, { duration: MORPH_MS }));
      if (action !== "cancel") runOnJS(onCommit)(action);
    },
  });

  const card = useAnimatedStyle(() => ({
    transform: [{ translateX: isLeft ? -x.get() : x.get() }],
  }));
  // Full-width underlay slid in with translateX (GPU-only); `clip` hides the unrevealed part.
  const underlay = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(mix.get(), [0, 1], [snoozeFill, settleFill]),
    borderColor: interpolateColor(mix.get(), [0, 1], [snoozeBorder, settleBorder]),
    ...swipeUnderlayWindowStyle(
      x.get(),
      cardWidth.get() > 0 ? cardWidth.get() : screenWidth,
      isLeft,
      interpolate(x.get(), [4, 20], [0, 1], Extrapolation.CLAMP),
    ),
  }));
  // Counter-translate so the action rows stay pinned to the revealed edge.
  const underlayContent = useAnimatedStyle(() =>
    swipeUnderlayContentStyle(x.get(), cardWidth.get() > 0 ? cardWidth.get() : screenWidth, isLeft),
  );
  const labelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(x.get(), [42, 68], [0, 1], Extrapolation.CLAMP),
  }));
  const clock = useAnimatedStyle(() => ({ opacity: 1 - mix.get() }));
  const check = useAnimatedStyle(() => ({ opacity: mix.get() }));

  return (
    <View
      style={styles.clip}
      onLayout={(event) => {
        const w = event.nativeEvent.layout.width;
        if (w > 0) cardWidth.set(w);
      }}
    >
      <Animated.View pointerEvents="none" style={[styles.underlay, underlay]}>
        <Animated.View style={[StyleSheet.absoluteFill, underlayContent]}>
          <Animated.View
            style={[
              styles.actionRow,
              isLeft ? styles.actionRowRightEdge : styles.actionRowLeftEdge,
              clock,
            ]}
          >
            <SymbolView name="clock" size={ICON_SIZE} tintColor={snoozeAccent} type="monochrome" />
            <Animated.View style={labelStyle}>
              <Text
                numberOfLines={1}
                className="text-xs font-t3-semibold"
                style={{ color: snoozeAccent }}
              >
                {gt`Snooze`}
              </Text>
            </Animated.View>
          </Animated.View>
          <Animated.View
            style={[
              styles.actionRow,
              isLeft ? styles.actionRowRightEdge : styles.actionRowLeftEdge,
              check,
            ]}
          >
            <SymbolView
              name="checkmark"
              size={ICON_SIZE}
              tintColor={settleAccent}
              type="monochrome"
            />
            <Animated.View style={labelStyle}>
              <Text
                numberOfLines={1}
                className="text-xs font-t3-semibold"
                style={{ color: settleAccent }}
              >
                {gt`Settle`}
              </Text>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={card}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    borderRadius: 16,
    overflow: "hidden",
    marginHorizontal: 8,
  },
  underlay: {
    bottom: 4,
    overflow: "hidden",
    position: "absolute",
    top: 4,
    left: 2,
    right: 2,
    borderRadius: 14,
    borderWidth: 1,
  },
  actionRow: {
    position: "absolute",
    top: 0,
    bottom: 0,
    alignItems: "center",
    gap: 6,
  },
  actionRowLeftEdge: {
    left: 14,
    flexDirection: "row",
  },
  actionRowRightEdge: {
    right: 14,
    flexDirection: "row-reverse",
  },
});
