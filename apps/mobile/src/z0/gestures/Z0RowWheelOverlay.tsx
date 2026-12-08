/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { radialSectorPosition } from "@t3tools/z0-gestures/radial-wheel";
import { PRESS_ARM_DELAY_MS } from "@t3tools/z0-gestures/press-ring";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Easing, Pressable, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { rowPress } from "./rowPressStore";
import { ROW_WHEEL_RADIUS } from "./useRowPressWheel";
import { useZ0Handedness } from "./useZ0Handedness";
import { z0Haptics } from "./z0Haptics";

const ITEM_SIZE = 54;
const RING_SIZE = 72;

/**
 * Root overlay for row presses. It never takes the touch: the row keeps the gesture, so one
 * stroke goes press, ring grows, wheel opens, drag onto a slot, lift. Items only take touches in
 * the `sticky` phase (finger lifted without a pick).
 */
export function Z0RowWheelOverlay() {
  const state = rowPress.useStore((value) => value);
  const reducedMotion = useReduceMotionEnabled();
  const { themeVariables } = useAppearancePreferences();
  const { layout } = useZ0Handedness();
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const [grow] = useState(() => new Animated.Value(0));
  const [bloom] = useState(() => new Animated.Value(0));

  const ringVisible = state.phase === "arming" || state.phase === "fired";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives native-animated ring from the press phase
  useEffect(() => {
    if (state.phase === "arming") {
      grow.setValue(0);
      if (reducedMotion) {
        grow.setValue(1);
        return;
      }
      const animation = Animated.sequence([
        Animated.delay(PRESS_ARM_DELAY_MS),
        Animated.timing(grow, {
          toValue: 1,
          duration: Math.max(1, state.holdMs - PRESS_ARM_DELAY_MS),
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]);
      animation.start();
      return () => animation.stop();
    }
    if (state.phase === "idle") grow.setValue(0);
  }, [grow, reducedMotion, state.holdMs, state.phase]);

  const wheelVisible = state.phase === "wheel" || state.phase === "sticky";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- blooms the wheel when it opens
  useEffect(() => {
    if (!wheelVisible) {
      bloom.setValue(0);
      return;
    }
    if (reducedMotion) {
      bloom.setValue(1);
      return;
    }
    Animated.spring(bloom, {
      toValue: 1,
      friction: 7,
      tension: 140,
      useNativeDriver: true,
    }).start();
  }, [bloom, reducedMotion, wheelVisible]);

  if (state.phase === "idle") return null;

  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const cardBg = themeVariables["--color-card"];
  const foreground = themeVariables["--color-foreground"];
  const border = themeVariables["--color-border"];
  const scrim = themeVariables["--color-backdrop"];
  const isLeft = state.phase === "sticky" || state.phase === "wheel" ? state.isLeft : layout.isLeft;

  return (
    <View
      ref={containerRef}
      collapsable={false}
      onLayout={() =>
        containerRef.current?.measureInWindow((x, y) => {
          setOrigin((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
        })
      }
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
    >
      {state.phase === "sticky" ? (
        <Pressable
          accessibilityLabel="Close quick actions"
          accessibilityRole="button"
          onPress={rowPress.dismiss}
          style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: 0.35 }]}
        />
      ) : null}

      {ringVisible ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: state.x - origin.x - RING_SIZE / 2,
            top: state.y - origin.y - RING_SIZE / 2,
            width: RING_SIZE,
            height: RING_SIZE,
            borderRadius: RING_SIZE / 2,
            borderWidth: 2,
            borderColor: primary,
            opacity: grow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.85] }),
            transform: [
              { scale: grow.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) },
            ],
          }}
        />
      ) : null}

      {wheelVisible ? (
        <>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: state.center.x - origin.x - 24,
              top: state.center.y - origin.y - 24,
              width: 48,
              height: 48,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: border,
              backgroundColor: cardBg,
              opacity: 0.8,
            }}
          />
          {state.actions.map((action, index) => {
            const offset = radialSectorPosition(
              index,
              state.actions.length,
              isLeft,
              ROW_WHEEL_RADIUS,
            );
            const selected = index === state.activeIndex;
            return (
              <Animated.View
                key={action.id}
                pointerEvents={state.phase === "sticky" ? "auto" : "none"}
                style={{
                  position: "absolute",
                  left: state.center.x - origin.x + offset.x - ITEM_SIZE / 2,
                  top: state.center.y - origin.y + offset.y - ITEM_SIZE / 2,
                  opacity: bloom,
                  transform: [{ scale: bloom }],
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    z0Haptics.keep(reducedMotion);
                    rowPress.dismiss();
                    action.onSelect();
                  }}
                  style={{
                    minWidth: ITEM_SIZE,
                    minHeight: ITEM_SIZE,
                    borderRadius: ITEM_SIZE / 2,
                    borderWidth: 1,
                    borderColor: selected ? primary : border,
                    backgroundColor: selected ? primary : cardBg,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 6,
                  }}
                >
                  <SymbolView
                    name={action.icon}
                    size={18}
                    tintColor={selected ? primaryFg : foreground}
                    type="monochrome"
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selected ? primaryFg : foreground,
                      fontSize: 9,
                      fontWeight: selected ? "700" : "500",
                      marginTop: 2,
                    }}
                  >
                    {action.label}
                  </Text>
                </Pressable>
              </Animated.View>
            );
          })}
        </>
      ) : null}
    </View>
  );
}
