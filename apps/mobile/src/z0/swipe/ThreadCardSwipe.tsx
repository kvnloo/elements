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
import { use, useCallback, useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, useWindowDimensions, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Extrapolation,
  interpolate,
  interpolateColor,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useResolveClassNames } from "uniwind";

import { swipeUnderlayContentStyle, swipeUnderlayWindowStyle } from "../motion/layoutFreeMotion";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { SwipeableScrollGateContext } from "../../features/home/scroll-gate";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  flattenThemeColor,
  themeColorToNativeColor,
  themeColorWithAlpha,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { jsProfileRender } from "../jsProfile";
import { criticalProgress } from "../nav/pagerMotion";
import {
  CARD_SWIPE_ACTIVE_OFFSET_X,
  CARD_SWIPE_FAIL_OFFSET_X,
  CARD_SWIPE_FAIL_OFFSET_Y,
} from "./cardSwipeDirection";

/** Cross-fade between the snooze clock and the settle check. */
const MORPH_MS = 120;
const RETURN_MS = 160;
const ICON_SIZE = 18;
/** Settle completion wash: sweeps across the whole card in the swipe direction, then lifts. */
const WASH_IN_MS = 140;
const WASH_HOLD_MS = 160;
const WASH_OUT_MS = 220;
const WASH_ALPHA = 0.3;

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

function colorString(resolved: unknown, fallback: string): string {
  return typeof resolved === "string" && resolved.length > 0 ? resolved : fallback;
}

function fireHaptic(kind: DetentHaptic) {
  if (kind === "medium") z0Haptics.confirm();
  else if (kind === "light") z0Haptics.detent();
  else z0Haptics.tick();
}

/**
 * Underlay tray: the action pills revealed behind the card. Mounted only while a swipe is live, so
 * a resting row carries none of its views, SVGs, theme hooks or animated styles.
 */
function ThreadCardSwipeTray({
  x,
  mix,
  cardWidth,
}: {
  readonly x: SharedValue<number>;
  readonly mix: SharedValue<number>;
  readonly cardWidth: SharedValue<number>;
}) {
  const gt = useGT();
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

  // Full-width underlay slid in with translateX (GPU-only); the clip frame hides the unrevealed part.
  const underlay = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(mix.get(), [0, 1], [snoozeFill, settleFill]),
    borderColor: interpolateColor(mix.get(), [0, 1], [snoozeBorder, settleBorder]),
    ...swipeUnderlayWindowStyle(
      x.get(),
      cardWidth.get() > 0 ? cardWidth.get() : screenWidth,
      false,
      interpolate(x.get(), [4, 20], [0, 1], Extrapolation.CLAMP),
    ),
  }));
  // Counter-translate so the action rows stay pinned to the revealed edge.
  const underlayContent = useAnimatedStyle(() =>
    swipeUnderlayContentStyle(x.get(), cardWidth.get() > 0 ? cardWidth.get() : screenWidth, false),
  );
  const labelStyle = useAnimatedStyle(() => ({
    opacity: interpolate(x.get(), [42, 68], [0, 1], Extrapolation.CLAMP),
  }));
  const clock = useAnimatedStyle(() => ({ opacity: 1 - mix.get() }));
  const check = useAnimatedStyle(() => ({ opacity: mix.get() }));

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.underlay, underlay]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, underlayContent]}>
        <Animated.View style={[styles.actionRow, styles.actionRowLeftEdge, clock]}>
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
        <Animated.View style={[styles.actionRow, styles.actionRowLeftEdge, check]}>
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
  );
}

/** Settle completion wash: sweeps across the card in the swipe direction, then lifts and unmounts. */
function ThreadCardSettleWash({
  cardWidth,
  reducedMotion,
  onDone,
}: {
  readonly cardWidth: SharedValue<number>;
  readonly reducedMotion: boolean;
  readonly onDone: () => void;
}) {
  const { width: screenWidth } = useWindowDimensions();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const pillBase = flattenThemeColor(theme["--color-card-alt"], dark ? "#181a17" : "#f4f3ee");
  const settleAccent = flattenThemeColor(
    theme["--color-update-foreground"] || theme["--color-primary"],
    dark ? "#151611" : "#ffffff",
  );
  const success = themeColorToNativeColor(
    colorString(useResolveClassNames("text-adaptive-emerald-600-400").color, settleAccent),
  );
  const washFill = themeColorWithAlpha(flattenThemeColor(success, pillBase), WASH_ALPHA);
  const washRim = themeColorWithAlpha(flattenThemeColor(success, pillBase), 0.6);

  /** `sweep` 0..1 slides the wash across the card, `wash` is its opacity. */
  const sweep = useSharedValue(reducedMotion ? 1 : 0);
  const wash = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the one-shot wash animation on mount
  useEffect(() => {
    if (!reducedMotion)
      sweep.set(withTiming(1, { duration: WASH_IN_MS, easing: criticalProgress }));
    wash.set(
      withSequence(
        withTiming(1, { duration: reducedMotion ? 0 : WASH_IN_MS / 2 }),
        withDelay(
          WASH_HOLD_MS,
          withTiming(0, { duration: WASH_OUT_MS }, (finished) => {
            if (finished) runOnJS(onDone)();
          }),
        ),
      ),
    );
  }, [onDone, reducedMotion, sweep, wash]);

  // GPU-only: translateX sweep plus opacity; the colour itself never animates.
  const washStyle = useAnimatedStyle(() => ({
    opacity: wash.get(),
    transform: [
      { translateX: (sweep.get() - 1) * (cardWidth.get() > 0 ? cardWidth.get() : screenWidth) },
    ],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      testID="thread-card-settle-wash"
      style={[styles.wash, { backgroundColor: washFill, borderColor: washRim }, washStyle]}
    />
  );
}

/**
 * Two-detent card swipe: a short RIGHTWARD drag arms Snooze, a long one arms Settle, and release
 * commits the armed detent. The direction does not follow handedness, and a leftward drag never
 * claims the card. A Settle commit washes the full card in the success green. The action tray and
 * wash mount lazily (swipe activation / settle commit) so resting rows stay light.
 */
function ThreadCardSwipeBody({
  children,
  canSnooze,
  onCommit,
}: {
  readonly children: ReactNode;
  readonly canSnooze: boolean;
  readonly onCommit: (action: SwipeCommit) => void;
}) {
  const reducedMotion = useReduceMotionEnabled();
  // Constant identity: the gate flips a SharedValue, never React state, so this row never re-renders on scroll.
  const scrollBlocked = use(SwipeableScrollGateContext)?.blocked;
  const { width: screenWidth } = useWindowDimensions();
  const [trayMounted, setTrayMounted] = useState(false);
  const [washMounted, setWashMounted] = useState(false);
  const unmountTray = () => setTrayMounted(false);
  const showWash = () => setWashMounted(true);
  const hideWash = useCallback(() => setWashMounted(false), []);

  const x = useSharedValue(0);
  const detent = useSharedValue<SwipeDetent>("none");
  const blocked = useSharedValue(false);
  const cardWidth = useSharedValue(0);
  const swipeGeom = useSharedValue<SwipeGeometry | undefined>(undefined);
  /** 0 = snooze clock, 1 = settle check. */
  const mix = useSharedValue(0);

  const pan = usePanGesture({
    // Constant config so the native pan is never rebuilt; the scroll gate is checked in onActivate.
    // Rightward past 14dp in both handedness modes; leftward past 10dp fails the card pan.
    activeOffsetX: CARD_SWIPE_ACTIVE_OFFSET_X,
    failOffsetX: CARD_SWIPE_FAIL_OFFSET_X,
    failOffsetY: CARD_SWIPE_FAIL_OFFSET_Y,
    // Geometry waits for activation, so vertical scrolls and stationary holds run no worklet at all.
    onActivate: (event) => {
      const width = cardWidth.get() > 0 ? cardWidth.get() : screenWidth;
      swipeGeom.set(adaptiveSwipeGeometry(width, event.absoluteX, screenWidth));
      const yielded =
        scrollBlocked?.get() === true ||
        arbitrateCardSwipe({ x: event.absoluteX }, { dx: 0, dy: 0 }) === "yield";
      blocked.set(yielded);
      if (!yielded) runOnJS(setTrayMounted)(true);
    },
    onUpdate: (event) => {
      if (blocked.get()) return;
      const geom = swipeGeom.get();
      const previous = detent.get();
      const dx = event.translationX;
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
      const dx = event.translationX;
      let action = blocked.get() ? "cancel" : commitAction(detent.get(), event.velocityX, dx, geom);
      if (event.canceled || (action === "snooze" && !canSnooze)) action = "cancel";
      detent.set("none");
      // A re-activation cancels this timing (finished === false), so the tray only unmounts at rest.
      x.set(
        withTiming(0, { duration: RETURN_MS, easing: criticalProgress }, (finished) => {
          if (finished) runOnJS(unmountTray)();
        }),
      );
      mix.set(withTiming(0, { duration: MORPH_MS }));
      if (action === "settle") runOnJS(showWash)();
      if (action !== "cancel") runOnJS(onCommit)(action);
    },
  });

  const card = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }],
  }));

  return (
    <View
      style={styles.clip}
      onLayout={(event) => {
        const w = event.nativeEvent.layout.width;
        if (w > 0) cardWidth.set(w);
      }}
    >
      {trayMounted ? <ThreadCardSwipeTray x={x} mix={mix} cardWidth={cardWidth} /> : null}
      <GestureDetector gesture={pan}>
        <Animated.View style={card}>{children}</Animated.View>
      </GestureDetector>
      {washMounted ? (
        <ThreadCardSettleWash
          cardWidth={cardWidth}
          reducedMotion={reducedMotion}
          onDone={hideWash}
        />
      ) : null}
    </View>
  );
}

export const ThreadCardSwipe = jsProfileRender("cardSwipe.render", ThreadCardSwipeBody);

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
  wash: {
    ...StyleSheet.absoluteFill,
    borderRadius: 16,
    borderWidth: 1,
  },
});
