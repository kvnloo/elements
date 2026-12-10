import {
  computeRailBounds,
  computeTimelineBins,
  resolveActiveTurnForVisibleIndex,
  resolveTargetAtY,
  resolveTimelineRailEdge,
  TIMELINE_CARD_IDLE_MS,
  TIMELINE_RAIL_ACTIVE_OPACITY,
  TIMELINE_RAIL_REST_OPACITY,
  type TimelineTurn,
} from "@t3tools/z0-gestures/timeline-rail";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";

const PILL_GAP_VERTICAL = 6;
const SETTLE_SPRING = { stiffness: 150, damping: 19.6, mass: 1 } as const;

const STATE_COLOR = {
  done: null,
  live: "#34d399",
  "needs-you": "#d7b986",
  error: "#ef4444",
} as const;

/**
 * Idle auto-hide timer. Refs are touched only inside the returned callbacks, and the component
 * only sees opaque hook results, so the React Compiler can memoize the gesture builders.
 * `armAutoHide` is declared before `setPressing`, which calls it directly (no ref indirection).
 */
function useAutoHide(onExpire: () => void) {
  const pressingRef = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armAutoHide = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (pressingRef.current) return;
      onExpire();
    }, TIMELINE_CARD_IDLE_MS);
  }, [onExpire]);
  const setPressing = useCallback(
    (down: boolean) => {
      pressingRef.current = down;
      if (!down) armAutoHide();
    },
    [armAutoHide],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer cleanup on unmount
  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    },
    [],
  );
  return { armAutoHide, setPressing };
}

/**
 * Ported & upgraded Dash Timeline Scrollbar (`PromptRail`).
 * Renders a predictive-back-safe vertical conversation turn rail (`12dp` thumb-side inset, mirrored for left-handed) supporting
 * both 1-tap direct jump and Pan scrubbing, a Plane C turn preview card, and a `↓ Latest` chip.
 */
export const ElementsTimelineRail = memo(function ElementsTimelineRail({
  turns,
  visibleFeedIndex,
  containerHeight,
  topInset,
  bottomInset,
  isAtEnd,
  hasLiveRun,
  onJumpToTurn,
  onQuoteTurn,
  onScrollToLatest,
}: {
  readonly turns: ReadonlyArray<TimelineTurn>;
  readonly visibleFeedIndex: number;
  readonly containerHeight: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly isAtEnd: boolean;
  readonly hasLiveRun: boolean;
  readonly onJumpToTurn: (turn: TimelineTurn) => void;
  readonly onQuoteTurn?: (turn: TimelineTurn) => void;
  readonly onScrollToLatest: () => void;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const { width: windowWidth } = useWindowDimensions();
  const edge = resolveTimelineRailEdge(useZ0Handedness().side);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const [scrubBinIndex, setScrubBinIndex] = useState<number | null>(null);
  const [cardVisible, setCardVisible] = useState(false);
  const lastBin = useSharedValue(-1);
  const railOpacity = useSharedValue(TIMELINE_RAIL_REST_OPACITY);

  const bounds = useMemo(
    () => computeRailBounds(containerHeight, topInset, bottomInset),
    [containerHeight, topInset, bottomInset],
  );
  const trackHeight = Math.max(48, bounds.height - 16);
  const bins = useMemo(() => computeTimelineBins(turns, trackHeight, 12), [turns, trackHeight]);

  const activeTurnIndex = useMemo(
    () => resolveActiveTurnForVisibleIndex(turns, visibleFeedIndex),
    [turns, visibleFeedIndex],
  );
  const activeBinIndex = useMemo(() => {
    const idx = bins.findIndex(
      (bin) => activeTurnIndex >= bin.startTurnIndex && activeTurnIndex <= bin.endTurnIndex,
    );
    return idx >= 0 ? idx : Math.max(0, bins.length - 1);
  }, [activeTurnIndex, bins]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated rail rest/active opacity
  useEffect(() => {
    const target =
      scrubBinIndex !== null || cardVisible
        ? TIMELINE_RAIL_ACTIVE_OPACITY
        : TIMELINE_RAIL_REST_OPACITY;
    railOpacity.set(
      reduceMotion
        ? withTiming(target, { duration: 120, reduceMotion: ReduceMotion.System })
        : withSpring(target, { ...SETTLE_SPRING, reduceMotion: ReduceMotion.System }),
    );
  }, [scrubBinIndex, cardVisible, railOpacity, reduceMotion]);

  const railAnimStyle = useAnimatedStyle(() => ({
    opacity: railOpacity.get(),
  }));

  // Auto-hide: the preview card dismisses itself TIMELINE_CARD_IDLE_MS after the last interaction.
  const hideCard = () => {
    setCardVisible(false);
    setScrubBinIndex(null);
  };
  const { armAutoHide, setPressing } = useAutoHide(hideCard);

  if (turns.length < 2 || containerHeight < 180) {
    return null;
  }

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const surfaceBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161816" : "#f4f3ee");
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, dark ? 0.16 : 0.12);
  const primaryInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);

  const displayBinIndex = scrubBinIndex ?? activeBinIndex;
  const displayBin = bins[displayBinIndex] ?? bins[0]!;
  const previewTurn = turns[displayBin?.primaryTurnIndex ?? 0] ?? turns[0]!;

  const commitBinIndex = (nextIdx: number, commitJump: boolean, haptic: boolean) => {
    armAutoHide();
    if (haptic) z0Haptics.tick();
    setScrubBinIndex(nextIdx);
    setCardVisible(true);
    const bin = bins[nextIdx];
    const targetTurn = bin ? turns[bin.primaryTurnIndex] : undefined;
    if (commitJump && targetTurn) {
      onJumpToTurn(targetTurn);
    }
  };

  const binCount = bins.length;
  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const pan = Gesture.Pan()
    .activeOffsetY([-4, 4])
    .failOffsetX([-20, 20])
    .onBegin(() => runOnJS(setPressing)(true))
    .onFinalize(() => runOnJS(setPressing)(false))
    .onStart((event) => {
      const nextIdx = resolveTargetAtY(event.y - 8, trackHeight, binCount);
      const changed = nextIdx !== lastBin.get();
      lastBin.set(nextIdx);
      runOnJS(commitBinIndex)(nextIdx, false, changed);
    })
    .onUpdate((event) => {
      const nextIdx = resolveTargetAtY(event.y - 8, trackHeight, binCount);
      const changed = nextIdx !== lastBin.get();
      lastBin.set(nextIdx);
      runOnJS(commitBinIndex)(nextIdx, false, changed);
    })
    .onEnd((event) => {
      const nextIdx = resolveTargetAtY(event.y - 8, trackHeight, binCount);
      lastBin.set(nextIdx);
      runOnJS(commitBinIndex)(nextIdx, true, true);
    });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Tap is a gesture factory, not a React component.
  const tap = Gesture.Tap().onEnd((event) => {
    const nextIdx = resolveTargetAtY(event.y - 8, trackHeight, binCount);
    lastBin.set(nextIdx);
    runOnJS(commitBinIndex)(nextIdx, true, true);
  });

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Simultaneous is a gesture factory, not a React component.
  const composed = Gesture.Simultaneous(pan, tap);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {cardVisible && previewTurn ? (
        <Animated.View
          entering={FadeIn.duration(140).reduceMotion(ReduceMotion.System)}
          exiting={FadeOut.duration(110).reduceMotion(ReduceMotion.System)}
          testID="z0-timeline-preview-card"
          onTouchStart={armAutoHide}
          style={[
            styles.previewCard,
            edge.card,
            {
              top: Math.max(topInset + 8, Math.min(bounds.top + bounds.height - 172, bounds.top)),
              width: Math.min(254, Math.max(204, windowWidth - 84)),
              backgroundColor: surfaceBg,
              borderColor: border,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text className="text-[11px] font-t3-semibold tabular-nums" style={{ color: muted }}>
              {gt`Turn ${previewTurn.turnIndex + 1} / ${previewTurn.totalTurns}`}
            </Text>
          </View>
          <Text numberOfLines={2} className="text-xs font-t3-semibold" style={{ color: fg }}>
            {previewTurn.promptPreview}
          </Text>
          <Text numberOfLines={2} className="mt-1 text-[11px]" style={{ color: muted }}>
            {previewTurn.replyPreview}
          </Text>

          <View style={styles.cardActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Jump to turn`}
              onPress={() => {
                z0Haptics.tick();
                onJumpToTurn(previewTurn);
                setScrubBinIndex(null);
              }}
              style={[styles.cardBtn, { backgroundColor: primary }]}
            >
              <Text className="text-xs font-t3-semibold" style={{ color: primaryInk }}>
                {gt`Jump`}
              </Text>
            </Pressable>

            {onQuoteTurn ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Quote turn in composer`}
                onPress={() => {
                  z0Haptics.tick();
                  onQuoteTurn(previewTurn);
                  setCardVisible(false);
                  setScrubBinIndex(null);
                }}
                style={[
                  styles.cardBtn,
                  {
                    backgroundColor: themeColorWithAlpha(fg, dark ? 0.08 : 0.05),
                    borderWidth: 1,
                    borderColor: border,
                  },
                ]}
              >
                <Text className="text-xs font-t3-medium" style={{ color: fg }}>
                  {gt`Quote`}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Copy prompt`}
              onPress={() => {
                z0Haptics.tick();
                void Clipboard.setStringAsync(previewTurn.promptPreview);
                setCardVisible(false);
              }}
              style={[
                styles.cardBtn,
                {
                  backgroundColor: themeColorWithAlpha(fg, dark ? 0.08 : 0.05),
                  borderWidth: 1,
                  borderColor: border,
                },
              ]}
            >
              <Text className="text-xs font-t3-medium" style={{ color: fg }}>
                {gt`Copy`}
              </Text>
            </Pressable>

            {previewTurn.prUrl ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open pull request`}
                onPress={() => {
                  z0Haptics.tick();
                  void Linking.openURL(previewTurn.prUrl!);
                }}
                style={[
                  styles.cardBtn,
                  {
                    backgroundColor: themeColorWithAlpha(fg, dark ? 0.08 : 0.05),
                    borderWidth: 1,
                    borderColor: border,
                  },
                ]}
              >
                <Text className="text-xs font-t3-medium" style={{ color: fg }}>
                  PR
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}

      <GestureDetector gesture={composed}>
        <Animated.View
          testID="z0-timeline-rail"
          accessibilityLabel={gt`Conversation timeline scrollbar`}
          hitSlop={edge.hitSlop}
          style={[
            styles.railCapsule,
            edge.capsule,
            { alignItems: edge.pillAlign },
            railAnimStyle,
            {
              top: bounds.top,
              height: bounds.height,
              backgroundColor: themeColorWithAlpha(
                surfaceBg,
                scrubBinIndex !== null || cardVisible ? (dark ? 0.78 : 0.86) : 0,
              ),
              borderColor: border,
            },
          ]}
        >
          {bins.map((bin, idx) => {
            const isSelected = idx === displayBinIndex;
            const stateTint = STATE_COLOR[bin.state];
            const color = isSelected
              ? primary
              : (stateTint ?? themeColorWithAlpha(fg, dark ? 0.46 : 0.36));
            return (
              <View
                key={bin.index}
                style={[
                  styles.pill,
                  {
                    width: isSelected ? Math.min(24, bin.pillWidthDp + 4) : bin.pillWidthDp,
                    height: isSelected ? 4 : 3,
                    backgroundColor: color,
                  },
                ]}
              />
            );
          })}
        </Animated.View>
      </GestureDetector>

      {!isAtEnd ? (
        <Pressable
          testID="z0-timeline-latest-chip"
          accessibilityRole="button"
          accessibilityLabel={hasLiveRun ? gt`Jump to live reply` : gt`Jump to latest message`}
          onPress={() => {
            z0Haptics.tick();
            setScrubBinIndex(null);
            setCardVisible(false);
            onScrollToLatest();
          }}
          style={({ pressed }) => [
            styles.latestChip,
            edge.chip,
            {
              bottom: Math.max(12, bottomInset + 10),
              backgroundColor: surfaceBg,
              borderColor: border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          {hasLiveRun ? <View style={styles.liveDot} /> : null}
          <Text className="text-xs font-t3-semibold" style={{ color: fg }}>
            {hasLiveRun ? gt`● Live` : gt`↓ Latest`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  railCapsule: {
    position: "absolute",
    width: 28,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: PILL_GAP_VERTICAL,
    zIndex: 18,
  },
  pill: {
    borderRadius: 2,
  },
  previewCard: {
    position: "absolute",
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    zIndex: 19,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  cardActions: {
    marginTop: 10,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  cardBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  latestChip: {
    position: "absolute",
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    zIndex: 18,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: "#34d399",
  },
});
