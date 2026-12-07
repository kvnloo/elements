import { useGT } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  FadeIn,
  FadeOut,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useEffect } from "react";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { useDisplayCutout } from "./useDisplayCutout";

export const ISLAND_HEIGHT = 52;
const PAGER_WIDTH = 156;
// 48 leaves the tab row 46dp inside the 1dp border; 44dp snaps to 43.8dp at density 2.625.
const PAGER_HEIGHT = 48;
const PAD = 3;
const RADIUS = PAGER_HEIGHT / 2;
const PAGES = 3;
const SLOT_WIDTH = (PAGER_WIDTH - PAD * 2) / PAGES;
const PILL_HEIGHT = PAGER_HEIGHT - PAD * 2;
const PILL_RADIUS = PILL_HEIGHT / 2;

const SETTLE_SPRING = { stiffness: 150, damping: 19.6, mass: 1 } as const;

export interface IslandStatusSummary {
  readonly callActive: boolean;
  readonly activeAgents: number;
  readonly pendingApprovals: number;
  readonly onOpenVoice?: () => void;
  readonly onOpenApprovals?: () => void;
}

/**
 * Cutout-aware Dynamic Island top capsule for Elements.
 * Keeps the 3-slot swipe indicator centered (`width * 0.39..0.61` compatible with `shell-e2e.py`)
 * while anchoring subtle dot-matrix live pulse wings around the physical camera punch-hole.
 */
export const ElementsIsland = memo(function ElementsIsland({
  labels,
  icons,
  tab,
  onTab,
  progress: external,
  status,
}: {
  readonly labels: readonly [string, string, string];
  readonly icons?: readonly [AppSymbolName, AppSymbolName, AppSymbolName];
  readonly tab: number;
  readonly onTab: (next: number) => void;
  readonly progress?: SharedValue<number>;
  readonly status?: IslandStatusSummary;
}) {
  const gt = useGT();
  const handed = useZ0Handedness();
  const reduceMotion = useReduceMotionEnabled();
  const [expanded, setExpanded] = useState(false);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const internal = useSharedValue(tab);
  const progress = external ?? internal;
  const pulse = useSharedValue(0.45);

  const hasLiveSignal = Boolean(
    status && (status.callActive || status.activeAgents > 0 || status.pendingApprovals > 0),
  );
  const cutout = useDisplayCutout(hasLiveSignal);

  // Only a call or a pending approval pulses. Running agents alone keep a steady dot, so an
  // idle home screen stops drawing frames.
  const needsAttention = Boolean(status && (status.callActive || status.pendingApprovals > 0));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives subtle ambient pulse animation on the Reanimated UI thread
  useEffect(() => {
    if (!needsAttention || reduceMotion) {
      cancelAnimation(pulse);
      pulse.set(0.8);
      return;
    }
    pulse.set(
      withRepeat(
        withSequence(withTiming(1, { duration: 900 }), withTiming(0.35, { duration: 900 })),
        -1,
        false,
      ),
    );
  }, [needsAttention, pulse, reduceMotion]);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(PAGES - 1, progress.get())) * SLOT_WIDTH }],
  }));

  const pulseDotStyle = useAnimatedStyle(() => ({
    opacity: pulse.get(),
    transform: [{ scale: interpolate(pulse.get(), [0.35, 1], [0.82, 1.16]) }],
  }));

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0b0c0c" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  // Plane C opaque backing for the island shell and expanded popover card.
  const islandBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#151614" : "#f7f6f2");
  const islandBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.18 : 0.12);
  const islandTopHighlight = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.24 : 0.14);
  const pillBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.22 : 0.14);
  const pillSpec = themeColorWithAlpha(theme["--color-primary-foreground"], 0.26);
  const activeInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const mutedInk = theme["--color-foreground-muted"];
  const textInk = theme["--color-foreground"];

  const toggleExpand = () => {
    z0Haptics.tick();
    setExpanded((prev) => !prev);
  };

  const liveColor = status?.callActive
    ? "#34d399"
    : (status?.pendingApprovals ?? 0) > 0
      ? primary
      : "#7BB8F5";

  return (
    <View pointerEvents="box-none" style={[styles.host, { paddingTop: cutout.topPadding }]}>
      <View testID="z0-gel-nav" collapsable={false} style={styles.row} pointerEvents="box-none">
        {hasLiveSignal ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Live activity island`}
            testID="z0-island-status-wing"
            onPress={toggleExpand}
            style={({ pressed }) => [
              styles.wingPill,
              handed.layout.isLeft ? styles.wingPillRight : styles.wingPillLeft,
              {
                backgroundColor: islandBg,
                borderColor: islandBorder,
                borderTopColor: islandTopHighlight,
                opacity: pressed ? 0.8 : 1,
                transform: [{ scale: pressed ? 0.94 : 1 }],
              },
            ]}
          >
            <Animated.View
              style={[styles.liveDot, { backgroundColor: liveColor }, pulseDotStyle]}
            />
            <Text className="text-[11px] font-t3-semibold tabular-nums" style={{ color: textInk }}>
              {status?.callActive
                ? "LIVE"
                : (status?.pendingApprovals ?? 0) > 0
                  ? `${status?.pendingApprovals}`
                  : `${status?.activeAgents}`}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          onLongPress={toggleExpand}
          accessibilityLabel={gt`Primary workspace pages`}
          style={[
            styles.capsule,
            {
              backgroundColor: islandBg,
              borderColor: islandBorder,
              borderTopColor: islandTopHighlight,
            },
          ]}
        >
          <Animated.View pointerEvents="none" style={[styles.pillTrack, pillStyle]}>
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
                  android_ripple={{
                    color: themeColorWithAlpha(textInk, 0.14),
                    borderless: true,
                    radius: 22,
                  }}
                  onPress={() => {
                    z0Haptics.tick();
                    onTab(i);
                  }}
                  style={styles.tab}
                >
                  <View style={styles.tabInner}>
                    {icon ? (
                      <SymbolView
                        name={icon}
                        size={16}
                        tintColor={selected ? activeInk : mutedInk}
                        type="monochrome"
                      />
                    ) : null}
                    <View
                      style={[
                        styles.matrixDot,
                        {
                          backgroundColor: selected ? activeInk : mutedInk,
                          opacity: selected ? 0.95 : 0.45,
                          width: selected ? 10 : 4,
                        },
                      ]}
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </Pressable>

        {cutout.hasCenterCutout && !hasLiveSignal ? (
          <View
            pointerEvents="none"
            style={[
              styles.cutoutAura,
              {
                borderColor: themeColorWithAlpha(primary, 0.24),
              },
            ]}
          />
        ) : null}
      </View>

      {expanded ? (
        <Animated.View
          entering={
            reduceMotion
              ? FadeIn.duration(120)
              : FadeIn.springify()
                  .stiffness(SETTLE_SPRING.stiffness)
                  .damping(SETTLE_SPRING.damping)
                  .reduceMotion(ReduceMotion.System)
          }
          exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
          testID="z0-island-expanded-card"
          style={[
            styles.expandedCard,
            {
              backgroundColor: islandBg,
              borderColor: islandBorder,
              borderTopColor: islandTopHighlight,
            },
          ]}
        >
          <View style={[styles.expandedHeader, { flexDirection: handed.layout.flexDirection }]}>
            <View style={styles.dotMatrixStrip}>
              {[0, 1, 2, 3, 4].map((dot) => (
                <View
                  key={dot}
                  style={[
                    styles.matrixCell,
                    {
                      backgroundColor:
                        hasLiveSignal && dot % 2 === 0
                          ? liveColor
                          : themeColorWithAlpha(textInk, 0.28),
                    },
                  ]}
                />
              ))}
            </View>
            <Text className="flex-1 text-xs font-t3-semibold" style={{ color: textInk }}>
              {status?.callActive
                ? gt`Voice session live`
                : (status?.pendingApprovals ?? 0) > 0
                  ? gt`${status?.pendingApprovals ?? 0} awaiting approval`
                  : (status?.activeAgents ?? 0) > 0
                    ? gt`${status?.activeAgents ?? 0} active threads`
                    : gt`All quiet on Studio`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Collapse island`}
              onPress={() => setExpanded(false)}
              style={styles.closeBtn}
            >
              <SymbolView name="xmark" size={13} tintColor={mutedInk} type="monochrome" />
            </Pressable>
          </View>
          <View style={[styles.expandedActions, { flexDirection: handed.layout.flexDirection }]}>
            {status?.onOpenVoice ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open live voice`}
                onPress={() => {
                  setExpanded(false);
                  status.onOpenVoice?.();
                }}
                style={[styles.expandedActionBtn, { backgroundColor: primary }]}
              >
                <SymbolView name="headphones" size={14} tintColor={activeInk} type="monochrome" />
                <Text className="text-xs font-t3-semibold" style={{ color: activeInk }}>
                  {gt`Voice`}
                </Text>
              </Pressable>
            ) : null}
            {status?.onOpenApprovals && (status?.pendingApprovals ?? 0) > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Review approvals`}
                onPress={() => {
                  setExpanded(false);
                  status.onOpenApprovals?.();
                }}
                style={[
                  styles.expandedActionBtn,
                  {
                    backgroundColor: themeColorWithAlpha(textInk, dark ? 0.1 : 0.06),
                    borderWidth: 1,
                    borderColor: islandBorder,
                  },
                ]}
              >
                <Text className="text-xs font-t3-semibold" style={{ color: textInk }}>
                  {gt`Needs You (${status.pendingApprovals})`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  host: {
    alignItems: "center",
    paddingBottom: 6,
    zIndex: 20,
  },
  row: {
    width: "100%",
    minHeight: ISLAND_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  wingPill: {
    position: "absolute",
    minHeight: 46,
    minWidth: 46,
    paddingHorizontal: 10,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  wingPillLeft: {
    left: 16,
  },
  wingPillRight: {
    right: 16,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  capsule: {
    width: PAGER_WIDTH,
    height: PAGER_HEIGHT,
    borderRadius: RADIUS,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  cutoutAura: {
    position: "absolute",
    top: -3,
    width: 18,
    height: 4,
    borderRadius: 2,
    borderWidth: 1,
  },
  pillTrack: {
    position: "absolute",
    top: PAD,
    left: PAD,
    width: SLOT_WIDTH,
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
  tabs: {
    position: "absolute",
    top: 0,
    left: PAD,
    width: SLOT_WIDTH * PAGES,
    height: PAGER_HEIGHT - 2,
    flexDirection: "row",
    zIndex: 1,
  },
  tab: {
    width: SLOT_WIDTH,
    height: PAGER_HEIGHT - 2,
    alignItems: "center",
    justifyContent: "center",
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  matrixDot: {
    height: 3,
    borderRadius: 1.5,
  },
  expandedCard: {
    marginTop: 8,
    width: 280,
    borderRadius: 20,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  expandedHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  dotMatrixStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  matrixCell: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  closeBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  expandedActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  expandedActionBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
});
