import { ONE_UI_MAX_EXPAND_DP } from "@t3tools/z0-gestures/one-ui-pull-header";
import { useGT } from "gt-react-native";
import { memo, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { GlassScrim } from "../glass/GlassScrimView";
import { glassTextScrimStyle } from "../glass/glassTextScrim";
import { z0Haptics } from "../gestures/z0Haptics";
import { pullHeaderPanelStyle } from "./layoutFreeMotion";

const SETTLE_SPRING = { stiffness: 150, damping: 19.6, mass: 1 } as const;

/**
 * Samsung One UI / Apple pull-down expandable reach header.
 * Compact at rest (`elements` + live dot), pulling down expands the Viewing Area by 176dp
 * so Row #1 drops right into one-handed thumb reach.
 */
export const OneUiPullHeader = memo(function OneUiPullHeader({
  expanded,
  onExpandedChange,
  activeCount,
  totalCount,
}: {
  readonly expanded: boolean;
  readonly onExpandedChange: (next: boolean) => void;
  readonly activeCount: number;
  readonly totalCount: number;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const { themeVariables: theme, glassTextScrim } = useAppearancePreferences();
  const progress = useSharedValue(expanded ? 1 : 0);
  const [open, setOpen] = useState(expanded);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated progress from external scroll/pull state
  useEffect(() => {
    // The panel keeps its static slot until the collapse slide finishes, so only
    // transform/opacity animate; the slot itself changes size once, never per frame.
    if (expanded) setOpen(true);
    const onSettled = (finished?: boolean) => {
      if (finished && !expanded) runOnJS(setOpen)(false);
    };
    progress.set(
      reduceMotion
        ? withTiming(
            expanded ? 1 : 0,
            { duration: 120, reduceMotion: ReduceMotion.System },
            onSettled,
          )
        : withSpring(
            expanded ? 1 : 0,
            { ...SETTLE_SPRING, reduceMotion: ReduceMotion.System },
            onSettled,
          ),
    );
  }, [expanded, progress, reduceMotion]);

  const setExpandedSafe = (next: boolean) => {
    if (next !== expanded) {
      z0Haptics.tick();
      onExpandedChange(next);
    }
  };

  const pan = Gesture.Pan()
    .activeOffsetY([-12, 12])
    .failOffsetX([-20, 20])
    .onEnd((event) => {
      if (event.translationY > 36) runOnJS(setExpandedSafe)(true);
      else if (event.translationY < -24) runOnJS(setExpandedSafe)(false);
    });

  const viewingStyle = useAnimatedStyle(() =>
    pullHeaderPanelStyle(
      progress.get(),
      ONE_UI_MAX_EXPAND_DP,
      interpolate(progress.get(), [0, 0.25, 1], [0, 0.4, 1]),
    ),
  );

  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, 0.1);

  return (
    <GestureDetector gesture={pan}>
      <View testID="z0-one-ui-header" style={styles.root}>
        <View
          style={[styles.viewingArea, { height: open ? ONE_UI_MAX_EXPAND_DP : 0 }]}
          pointerEvents={open ? "auto" : "none"}
        >
          <Animated.View style={[styles.viewingPanel, viewingStyle]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Collapse pull-down reach header`}
              onPress={() => setExpandedSafe(false)}
              style={styles.viewingInner}
            >
              <GlassScrim scrim={glassTextScrim} shape="card">
                <Text className="text-3xl font-t3-bold tracking-tight" style={{ color: fg }}>
                  elements
                </Text>
                <Text className="mt-1 text-sm" style={{ color: muted }}>
                  {activeCount > 0
                    ? gt`${activeCount} active · ${totalCount} threads in reach`
                    : gt`${totalCount} threads ready in thumb reach`}
                </Text>
                <View style={[styles.pullPill, { borderColor: border }]}>
                  <SymbolView name="chevron.up" size={12} tintColor={muted} type="monochrome" />
                  <Text className="text-xs font-t3-medium" style={{ color: muted }}>
                    {gt`Tap or scroll up to collapse`}
                  </Text>
                </View>
              </GlassScrim>
            </Pressable>
          </Animated.View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            expanded ? gt`Collapse One UI reach header` : gt`Pull down for thumb reach`
          }
          onPress={() => setExpandedSafe(!expanded)}
          style={styles.compactRow}
        >
          <View
            style={
              glassTextScrim === undefined
                ? styles.brandRow
                : [styles.brandRow, glassTextScrimStyle(glassTextScrim, "pill")]
            }
          >
            <Text className="text-xl font-t3-semibold tracking-tight" style={{ color: fg }}>
              elements
            </Text>
            {activeCount > 0 ? (
              <View style={styles.activeBadge}>
                <View style={styles.activeDot} />
                <Text className="text-xs font-t3-medium tabular-nums" style={{ color: muted }}>
                  {activeCount}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={[styles.gripBar, { backgroundColor: themeColorWithAlpha(fg, 0.18) }]} />
        </Pressable>
      </View>
    </GestureDetector>
  );
});

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 6,
  },
  viewingArea: {
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  viewingPanel: {
    height: ONE_UI_MAX_EXPAND_DP,
    justifyContent: "flex-end",
  },
  viewingInner: {
    paddingBottom: 16,
    paddingTop: 12,
    justifyContent: "flex-end",
  },
  pullPill: {
    marginTop: 14,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 18,
    borderWidth: 1,
  },
  compactRow: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  activeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#d7b986",
  },
  gripBar: {
    width: 28,
    height: 3,
    borderRadius: 1.5,
  },
});
