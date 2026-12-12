import { REACH_SLOT_DP } from "@t3tools/z0-gestures/reachability-header";
import { useGT } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { pullHeaderPanelStyle } from "./layoutFreeMotion";
import { useReachabilityContext, type ReachabilityCore } from "./reachabilityPull";

/** How far the title row follows the finger before the header settles. */
const RUBBER_BAND_DP = 24;
/** Scale the title grows to as it settles into the expanded header. */
const TITLE_EXPANDED_SCALE = 1.15;
/** How far the accessory moves aside so the grown title never overlaps it. */
const ACCESSORY_SHIFT_DP = 14;

/**
 * One title row that morphs between compact and expanded; expanding drops a reach slot above it,
 * and pulling an open header again refreshes. Give `title` for a text title (Home), or `children`
 * to keep a tab's own app bar row as the one row.
 */
export const ReachabilityHeader = memo(function ReachabilityHeader(props: {
  readonly core?: ReachabilityCore | null;
  readonly title?: string;
  /** Shown beside the text title, such as the live count badge. */
  readonly accessory?: ReactNode;
  readonly subtitle?: string;
  readonly children?: ReactNode;
  readonly testID?: string;
}) {
  const gt = useGT();
  const context = useReachabilityContext();
  const core = props.core ?? context;
  const { themeVariables: theme } = useAppearancePreferences();
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];

  const progress = core?.progress;
  const refreshProgress = core?.refreshProgress;
  const open = core?.open ?? false;

  const panelStyle = useAnimatedStyle(() => {
    const p = progress?.get() ?? 0;
    return pullHeaderPanelStyle(p, REACH_SLOT_DP, interpolate(p, [0, 0.25, 1], [0, 0.4, 1]));
  });
  // Before the slot opens the row itself follows the finger; transform only (A2 motion budget).
  const rowStyle = useAnimatedStyle(() => {
    const p = progress?.get() ?? 0;
    return { transform: [{ translateY: open ? 0 : p * RUBBER_BAND_DP }] };
  });
  const titleStyle = useAnimatedStyle(() => {
    const p = progress?.get() ?? 0;
    return { transform: [{ scale: interpolate(p, [0, 1], [1, TITLE_EXPANDED_SCALE]) }] };
  });
  const accessoryStyle = useAnimatedStyle(() => {
    const p = progress?.get() ?? 0;
    return { transform: [{ translateX: p * ACCESSORY_SHIFT_DP }] };
  });
  const refreshStyle = useAnimatedStyle(() => {
    const r = refreshProgress?.get() ?? 0;
    return {
      opacity: interpolate(r, [0, 0.2, 1], [0.35, 0.6, 1]),
      transform: [{ rotate: `${r * 270}deg` }],
    };
  });

  if (!core) return props.children ?? null;

  const expanded = core.stage === "expanded";
  const toggle = (next: boolean) => {
    if (next === expanded) return;
    z0Haptics.tick(core.reduceMotion);
    core.settle(next ? "expanded" : "compact");
  };
  const toggleLabel = expanded ? gt`Collapse One UI reach header` : gt`Pull down for thumb reach`;

  return (
    <View testID={props.testID ?? "z0-reachability-header"} style={styles.root}>
      <View
        style={[styles.slot, { height: open ? REACH_SLOT_DP : 0 }]}
        pointerEvents={open ? "auto" : "none"}
      >
        <Animated.View style={[styles.panel, panelStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Collapse pull-down reach header`}
            onPress={() => toggle(false)}
            style={styles.panelInner}
          >
            <View style={styles.refreshSlot}>
              {core.refreshing ? (
                <AppActivityIndicator size="small" color={muted} />
              ) : (
                <Animated.View style={refreshStyle}>
                  <SymbolView
                    name="arrow.clockwise"
                    size={16}
                    tintColor={muted}
                    type="monochrome"
                  />
                </Animated.View>
              )}
            </View>
            {props.subtitle ? (
              <Text className="text-sm" style={{ color: muted }}>
                {props.subtitle}
              </Text>
            ) : null}
          </Pressable>
        </Animated.View>
      </View>

      <Animated.View style={rowStyle}>
        {props.title !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={toggleLabel}
            onPress={() => toggle(!expanded)}
            style={[styles.titleRow, styles.titleInset]}
          >
            <View style={styles.brandRow}>
              <Animated.View style={[styles.titleOrigin, titleStyle]}>
                <Text className="text-xl font-t3-semibold tracking-tight" style={{ color: fg }}>
                  {props.title}
                </Text>
              </Animated.View>
              {props.accessory ? (
                <Animated.View style={accessoryStyle}>{props.accessory}</Animated.View>
              ) : null}
            </View>
          </Pressable>
        ) : (
          props.children
        )}
      </Animated.View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={toggleLabel}
        onPress={() => toggle(!expanded)}
        hitSlop={10}
        style={styles.gripHit}
      >
        <View style={[styles.gripBar, { backgroundColor: themeColorWithAlpha(fg, 0.18) }]} />
      </Pressable>
    </View>
  );
});

/** Live count beside the Home title. */
export function ReachabilityActiveBadge(props: { readonly count: number }) {
  const { themeVariables: theme } = useAppearancePreferences();
  if (props.count <= 0) return null;
  return (
    <View style={styles.activeBadge}>
      <View style={styles.activeDot} />
      <Text
        className="text-xs font-t3-medium tabular-nums"
        style={{ color: theme["--color-foreground-muted"] }}
      >
        {props.count}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingBottom: 4,
  },
  slot: {
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  panel: {
    height: REACH_SLOT_DP,
    justifyContent: "flex-end",
  },
  panelInner: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  refreshSlot: {
    minHeight: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
  },
  titleInset: {
    paddingHorizontal: 16,
    paddingTop: 2,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  titleOrigin: {
    transformOrigin: "left center",
  },
  gripHit: {
    alignSelf: "center",
    paddingVertical: 2,
  },
  gripBar: {
    width: 28,
    height: 3,
    borderRadius: 1.5,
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
});
