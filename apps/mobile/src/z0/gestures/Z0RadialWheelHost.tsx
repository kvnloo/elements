/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import {
  clampRadialCenter,
  radialSectorPosition,
  resolveRadialSector,
} from "@t3tools/z0-gestures/radial-wheel";
import { useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { z0OverlayEdgeColor } from "../edgeSeparation";
import { colorWithAlphaHex } from "../glass/windowGlass";
import { Z0LiquidGlassView } from "../glass/Z0LiquidGlassView";
import { useZ0Handedness } from "./useZ0Handedness";
import { z0Haptics } from "./z0Haptics";

export interface Z0RadialWheelAction {
  readonly id: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onSelect: () => void;
}

export interface Z0RadialWheelHostProps {
  readonly visible: boolean;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly actions: readonly Z0RadialWheelAction[];
  readonly onDismiss: () => void;
}

const WHEEL_RADIUS = 88;
const ITEM_SIZE = 54;

/**
 * Clamped, handedness-aware Swype press-slide-release radial quick action overlay.
 * Renders 3-8 tactile >= 44dp actions around the thumb with angular hysteresis.
 */
export function Z0RadialWheelHost(props: Z0RadialWheelHostProps) {
  const { width, height } = useWindowDimensions();
  const { layout } = useZ0Handedness();
  const reducedMotion = useReduceMotionEnabled();
  const {
    themeVariables,
    themeAppearance,
    windowGlass,
    windowGlassMaterial,
    windowGlassIntensity,
    windowGlassAvailable,
  } = useAppearancePreferences();
  const [activeIndex, setActiveIndex] = useState(-1);

  if (!props.visible || props.actions.length === 0) return null;

  const center = clampRadialCenter(props.anchorX, props.anchorY, width, height, WHEEL_RADIUS + 20);
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const cardBg = themeVariables["--color-card"];
  // Opaque even under window glass; `--color-sheet-solid` is cleared there and leaked the rows.
  const sheetBg = themeVariables["--color-overlay-solid"];
  const foreground = themeVariables["--color-foreground"];
  const border = z0OverlayEdgeColor(themeVariables, themeAppearance === "dark");
  const scrimBg = themeVariables["--color-backdrop"];

  const updateFromPoint = (pageX: number, pageY: number) => {
    const sector = resolveRadialSector({
      dx: pageX - center.x,
      dy: pageY - center.y,
      count: props.actions.length,
      isLeft: layout.isLeft,
      previousSector: activeIndex,
    });
    if (sector !== activeIndex) {
      if (sector >= 0) z0Haptics.tick(reducedMotion);
      setActiveIndex(sector);
    }
  };

  const commitAndDismiss = () => {
    const selected = activeIndex >= 0 ? props.actions[activeIndex] : undefined;
    setActiveIndex(-1);
    if (selected) {
      z0Haptics.confirm(reducedMotion);
      selected.onSelect();
    }
    props.onDismiss();
  };

  return (
    <Modal
      transparent
      visible={props.visible}
      animationType="fade"
      onRequestClose={props.onDismiss}
    >
      <View
        onTouchMove={(event) => updateFromPoint(event.nativeEvent.pageX, event.nativeEvent.pageY)}
        onTouchEnd={commitAndDismiss}
        style={{
          flex: 1,
          backgroundColor: scrimBg,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close radial quick actions"
          onPress={() => {
            setActiveIndex(-1);
            props.onDismiss();
          }}
          style={{ flex: 1 }}
        >
          <View
            style={{
              position: "absolute",
              left: center.x - 24,
              top: center.y - 24,
              width: 48,
              height: 48,
              borderRadius: 24,
              borderWidth: 1,
              borderColor: border,
              backgroundColor:
                windowGlassAvailable && windowGlass !== "off"
                  ? colorWithAlphaHex(cardBg, 0.72)
                  : sheetBg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SymbolView name="xmark" size={16} tintColor={foreground} type="monochrome" />
          </View>

          {props.actions.map((action, index) => {
            const offset = radialSectorPosition(
              index,
              props.actions.length,
              layout.isLeft,
              WHEEL_RADIUS,
            );
            const selected = index === activeIndex;
            const left = center.x + offset.x - ITEM_SIZE / 2;
            const top = center.y + offset.y - ITEM_SIZE / 2;
            return (
              <Pressable
                key={action.id}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                accessibilityState={{ selected }}
                onPress={() => {
                  z0Haptics.confirm(reducedMotion);
                  setActiveIndex(-1);
                  action.onSelect();
                  props.onDismiss();
                }}
                style={{
                  position: "absolute",
                  left,
                  top,
                  minWidth: ITEM_SIZE,
                  minHeight: ITEM_SIZE,
                  borderRadius: ITEM_SIZE / 2,
                  overflow: "hidden",
                  borderWidth: 1,
                  borderColor: selected ? primary : border,
                  backgroundColor: selected
                    ? primary
                    : windowGlassAvailable && windowGlass !== "off"
                      ? colorWithAlphaHex(cardBg, 0.84)
                      : sheetBg,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: 6,
                }}
              >
                {windowGlassAvailable && windowGlass !== "off" && !selected ? (
                  <Z0LiquidGlassView
                    kind="lens"
                    preset={windowGlass}
                    material={windowGlassMaterial}
                    intensity={windowGlassIntensity}
                    blurRadius={20}
                    cornerRadius={ITEM_SIZE / 2}
                    tintColor={colorWithAlphaHex(cardBg, 0.55)}
                    accentColor={primary}
                    reduceMotion={reducedMotion}
                    captureBackdrop={false}
                    pointerEvents="none"
                    style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
                  />
                ) : null}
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
            );
          })}
        </Pressable>
      </View>
    </Modal>
  );
}
