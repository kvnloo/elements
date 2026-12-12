import { useGT } from "gt-react-native";
import { memo } from "react";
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
import { z0EdgeColor } from "../edgeSeparation";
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

export interface IslandStatusSummary {
  readonly callActive: boolean;
  readonly activeAgents: number;
  readonly pendingApprovals: number;
  readonly onOpenVoice?: () => void;
  readonly onOpenApprovals?: () => void;
}

/**
 * Cutout-aware Dynamic Island top capsule for Elements.
 * Keeps the 3-slot swipe indicator centered (`width * 0.39..0.61` compatible with `shell-e2e.py`).
 * The live-activity pill + active-threads card live in the bottom dock (`LiveActivityDockPill`),
 * so the island only uses `status` to size the cutout padding.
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
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const internal = useSharedValue(tab);
  const progress = external ?? internal;

  const hasLiveSignal = Boolean(
    status && (status.callActive || status.activeAgents > 0 || status.pendingApprovals > 0),
  );
  const cutout = useDisplayCutout(hasLiveSignal);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(PAGES - 1, progress.get())) * SLOT_WIDTH }],
  }));

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0b0c0c" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  // Plane C opaque backing for the island shell.
  const islandBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#151614" : "#f7f6f2");
  const islandBorder = z0EdgeColor(theme, dark, islandBg, 0.18, 0.12, screenBg);
  const islandTopHighlight = dark
    ? themeColorWithAlpha(theme["--color-foreground"], 0.24)
    : islandBorder;
  const pillBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.22 : 0.14);
  const pillSpec = themeColorWithAlpha(theme["--color-primary-foreground"], 0.26);
  const activeInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const mutedInk = theme["--color-foreground-muted"];
  const textInk = theme["--color-foreground"];

  return (
    <View pointerEvents="box-none" style={[styles.host, { paddingTop: cutout.topPadding }]}>
      <View testID="z0-gel-nav" collapsable={false} style={styles.row} pointerEvents="box-none">
        <View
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
        </View>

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
});
