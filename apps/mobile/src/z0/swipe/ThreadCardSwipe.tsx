import {
  arbitrateCardSwipe,
  commitAction,
  detentHaptic,
  nextDetent,
  trackOffset,
  type DetentHaptic,
  type SwipeDetent,
} from "@t3tools/z0-gestures/swipe-detents";
import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { z0Haptics } from "../gestures/z0Haptics";

const CYAN = "rgb(76, 201, 224)";
const CYAN_WASH = "rgba(76, 201, 224, 0.2)";
const GOLD = "rgb(230, 210, 178)";
const GOLD_WASH = "rgba(215, 185, 134, 0.26)";
/** Cross-fade between the snooze clock and the settle check. */
const MORPH_MS = 120;
const RETURN_MS = 180;
const ICON_SIZE = 22;
const ICON_INSET = 20;
const FAIL_OFFSET_Y: [number, number] = [-10, 10];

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
 * armed detent. One underlay morphs from a cyan clock to a gold check. `canSnooze` false skips the
 * short detent so the card never offers an action the row cannot take.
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
  const x = useSharedValue(0);
  const detent = useSharedValue<SwipeDetent>("none");
  const blocked = useSharedValue(false);
  /** 0 = snooze clock, 1 = settle check. */
  const mix = useSharedValue(0);

  const pan = usePanGesture({
    // Rightward only; leftward and vertical drags stay with the pager and the list.
    activeOffsetX: [-1e5, 10],
    failOffsetY: FAIL_OFFSET_Y,
    onBegin: (event) => {
      blocked.set(arbitrateCardSwipe({ x: event.absoluteX }, { dx: 0, dy: 0 }) === "yield");
    },
    onUpdate: (event) => {
      if (blocked.get()) return;
      const previous = detent.get();
      let next = nextDetent(previous, event.translationX);
      if (next === "snooze" && !canSnooze) next = "none";
      if (next !== previous) {
        detent.set(next);
        const haptic = detentHaptic(previous, next);
        if (haptic) runOnJS(fireHaptic)(haptic);
        mix.set(withTiming(next === "settle" ? 1 : 0, { duration: MORPH_MS }));
      }
      x.set(trackOffset(event.translationX));
    },
    onDeactivate: (event) => {
      let action = blocked.get()
        ? "cancel"
        : commitAction(detent.get(), event.velocityX, event.translationX);
      if (event.canceled || (action === "snooze" && !canSnooze)) action = "cancel";
      detent.set("none");
      x.set(withTiming(0, { duration: RETURN_MS, easing: Easing.out(Easing.cubic) }));
      mix.set(withTiming(0, { duration: MORPH_MS }));
      if (action !== "cancel") runOnJS(onCommit)(action);
    },
  });

  const card = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const underlay = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(mix.get(), [0, 1], [CYAN_WASH, GOLD_WASH]),
    opacity: interpolate(x.get(), [0, 12], [0, 1], Extrapolation.CLAMP),
    width: x.get(),
  }));
  const clock = useAnimatedStyle(() => ({ opacity: 1 - mix.get() }));
  const check = useAnimatedStyle(() => ({ opacity: mix.get() }));

  return (
    <View>
      <Animated.View pointerEvents="none" style={[styles.underlay, underlay]}>
        <Animated.View style={[styles.icon, clock]}>
          <SymbolView name="clock" size={ICON_SIZE} tintColor={CYAN} type="monochrome" />
        </Animated.View>
        <Animated.View style={[styles.icon, check]}>
          <SymbolView name="checkmark" size={ICON_SIZE} tintColor={GOLD} type="monochrome" />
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
