import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const CLOSED_MIN_PAD = 8;

/**
 * Bottom dock that rides the IME (ported from Dash). Android 15 does not always resize the
 * window, so padding is not enough: translate by KeyboardController's UI-thread keyboard
 * height (negative when open) and drop the safe-area pad as the keyboard covers it.
 */
export function KeyboardDock({
  children,
  style,
}: {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const { height, progress } = useReanimatedKeyboardAnimation();
  const lift = useAnimatedStyle(() => ({
    transform: [{ translateY: height.value }],
    paddingBottom: Math.max(insets.bottom, CLOSED_MIN_PAD) * (1 - progress.value),
  }));
  return <Animated.View style={[styles.stick, style, lift]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  stick: { width: "100%" },
});
