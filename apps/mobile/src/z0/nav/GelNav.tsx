import { useGT } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";

export const GEL_NAV_HEIGHT = 56;
const PAGER_WIDTH = 156;
const PAGER_HEIGHT = 46;
const PAD = 3;
const RADIUS = PAGER_HEIGHT / 2;
const PAGES = 3;
export const GEL_SLOT_WIDTH = (PAGER_WIDTH - PAD * 2) / PAGES;
const PILL_HEIGHT = PAGER_HEIGHT - PAD * 2;
const PILL_RADIUS = PILL_HEIGHT / 2;
const DOT = 5;
const ICON_BUTTON_SIZE = 44;

/**
 * Circular 44dp navigation chrome button matching GelNav's themed surface & border tokens.
 */
export const GelNavIconButton = memo(function GelNavIconButton({
  icon,
  accessibilityLabel,
  onPress,
  active = false,
  testID,
}: {
  readonly icon: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly active?: boolean;
  readonly testID?: string;
}) {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const surfaceColor = active
    ? primary
    : themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.96 : 0.98);
  const borderColor = active
    ? themeColorWithAlpha(theme["--color-foreground"], dark ? 0.24 : 0.14)
    : theme["--color-border"];
  const topHighlight = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.16 : 0.1);
  const iconTint = active
    ? themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5)
    : theme["--color-header-foreground"];

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={active ? { selected: true } : undefined}
      android_ripple={{ borderless: true, radius: 22 }}
      onPress={() => {
        z0Haptics.tick();
        onPress();
      }}
      style={({ pressed }) => [
        styles.circleButton,
        {
          backgroundColor: surfaceColor,
          borderColor,
          borderTopColor: topHighlight,
          opacity: pressed ? 0.78 : 1,
          transform: [{ scale: pressed ? 0.94 : 1 }],
        },
      ]}
    >
      <SymbolView name={icon} size={19} tintColor={iconTint} type="monochrome" />
    </Pressable>
  );
});

/**
 * Three-page workspace capsule with an active themed gel pill. Reads the shared `progress` value
 * written by `GesturePager` so it tracks the finger 1:1 with zero second animation. Handedness
 * mirrors `leading` and `trailing` slots so thumb controls stay on the preferred side.
 */
export const GelNav = memo(function GelNav({
  labels,
  icons,
  tab,
  onTab,
  progress: external,
  leading,
  trailing,
}: {
  readonly labels: readonly [string, string, string];
  readonly icons?: readonly [AppSymbolName, AppSymbolName, AppSymbolName];
  readonly tab: number;
  readonly onTab: (next: number) => void;
  readonly progress?: SharedValue<number>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const { layout } = useZ0Handedness();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const internal = useSharedValue(tab);
  const progress = external ?? internal;
  const pill = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(PAGES - 1, progress.get())) * GEL_SLOT_WIDTH }],
  }));

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const pagerBg = themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.96 : 0.98);
  const pagerBorder = theme["--color-border"];
  const pagerHighlight = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.16 : 0.1);
  const pillBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.22 : 0.14);
  const pillSpec = themeColorWithAlpha(theme["--color-primary-foreground"], 0.26);
  const pillShade = themeColorWithAlpha("#000000", dark ? 0.16 : 0.08);
  const activeInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const inactiveInk = theme["--color-foreground-muted"];

  return (
    <View style={styles.wrap} pointerEvents="box-none" collapsable={false} testID="z0-gel-nav">
      <View style={[styles.row, { flexDirection: layout.flexDirection }]}>
        {leading}
        <View
          style={[styles.pager, { backgroundColor: pagerBg }]}
          accessibilityLabel={gt`Primary workspace pages`}
        >
          <Animated.View pointerEvents="none" style={[styles.pillTrack, pill]}>
            <View
              style={[
                styles.pill,
                {
                  backgroundColor: primary,
                  borderColor: pillBorder,
                },
              ]}
            >
              <View style={[styles.spec, { backgroundColor: pillSpec }]} />
              <View style={[styles.shade, { backgroundColor: pillShade }]} />
            </View>
          </Animated.View>
          <View style={styles.tabs}>
            {labels.map((label, i) => {
              const selected = i === tab;
              const icon = icons?.[i];
              return (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected }}
                  android_ripple={{ color: "transparent" }}
                  onPress={() => {
                    z0Haptics.tick();
                    onTab(i);
                  }}
                  style={styles.tab}
                >
                  {icon ? (
                    <SymbolView
                      name={icon}
                      size={17}
                      tintColor={selected ? activeInk : inactiveInk}
                      type="monochrome"
                    />
                  ) : (
                    <View
                      pointerEvents="none"
                      style={[styles.dot, { backgroundColor: selected ? activeInk : inactiveInk }]}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
          <View
            pointerEvents="none"
            style={[styles.hair, { borderColor: pagerBorder, borderTopColor: pagerHighlight }]}
          />
        </View>
        {trailing}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { height: GEL_NAV_HEIGHT, backgroundColor: "transparent", overflow: "visible" },
  row: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 12,
    overflow: "visible",
  },
  circleButton: {
    width: ICON_BUTTON_SIZE,
    height: ICON_BUTTON_SIZE,
    borderRadius: ICON_BUTTON_SIZE / 2,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  pager: {
    width: PAGER_WIDTH,
    height: PAGER_HEIGHT,
    borderRadius: RADIUS,
    overflow: "visible",
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  hair: {
    ...StyleSheet.absoluteFill,
    borderRadius: RADIUS,
    borderWidth: 1,
  },
  pillTrack: {
    position: "absolute",
    top: PAD,
    left: PAD,
    width: GEL_SLOT_WIDTH,
    height: PILL_HEIGHT,
  },
  pill: {
    flex: 1,
    borderRadius: PILL_RADIUS,
    borderWidth: 1,
    overflow: "hidden",
  },
  spec: {
    position: "absolute",
    top: 0,
    left: 6,
    right: 6,
    height: 1,
  },
  shade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 6,
  },
  tabs: {
    position: "absolute",
    top: PAD,
    left: PAD,
    width: GEL_SLOT_WIDTH * PAGES,
    height: PILL_HEIGHT,
    flexDirection: "row",
    zIndex: 1,
  },
  tab: {
    width: GEL_SLOT_WIDTH,
    height: PILL_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
});
