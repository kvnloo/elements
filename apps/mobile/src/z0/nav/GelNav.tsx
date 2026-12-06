import { useGT } from "gt-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";

const GOLD_68 = "rgba(215, 185, 134, 0.68)";
const GOLD_RIM = "rgb(230, 210, 178)";
const GLASS_FILL = "rgba(12, 13, 11, 0.874)";
const GLASS_HAIR = "rgba(236, 232, 223, 0.16)";
const GLASS_HIGHLIGHT = "rgba(255, 255, 255, 0.18)";

export const GEL_NAV_HEIGHT = 60;
const PAGER_WIDTH = 144;
const PAGER_HEIGHT = 50;
const PAD = 3;
const RADIUS = 16;
const PAGES = 3;
export const GEL_SLOT_WIDTH = (PAGER_WIDTH - PAD * 2) / PAGES;
const PILL_HEIGHT = PAGER_HEIGHT - PAD * 2;
const DOT = 4;

/**
 * Three-dot pager with a gold gel pill. The pill reads the same shared `progress` the pager writes,
 * so it tracks the finger 1:1 with no second animation. Handedness mirrors the leading and trailing
 * slots so the thumb-side control stays on the natural edge.
 */
export const GelNav = memo(function GelNav({
  labels,
  tab,
  onTab,
  progress: external,
  leading,
  trailing,
}: {
  readonly labels: readonly [string, string, string];
  readonly tab: number;
  readonly onTab: (next: number) => void;
  readonly progress?: SharedValue<number>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  const gt = useGT();
  const { layout } = useZ0Handedness();
  const internal = useSharedValue(tab);
  const progress = external ?? internal;
  const pill = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(PAGES - 1, progress.get())) * GEL_SLOT_WIDTH }],
  }));

  return (
    <View style={styles.wrap} pointerEvents="box-none" collapsable={false} testID="z0-gel-nav">
      <View style={[styles.row, { flexDirection: layout.flexDirection }]}>
        {leading}
        <View style={styles.pager} accessibilityLabel={gt`Primary workspace pages`}>
          <Animated.View pointerEvents="none" style={[styles.pillTrack, pill]}>
            <View style={styles.pill}>
              <View style={styles.spec} />
              <View style={styles.shade} />
            </View>
          </Animated.View>
          <View style={styles.tabs}>
            {labels.map((label, i) => (
              <Pressable
                key={label}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: i === tab }}
                android_ripple={{ color: "transparent" }}
                onPress={() => {
                  z0Haptics.tick();
                  onTab(i);
                }}
                style={styles.tab}
              >
                <View
                  pointerEvents="none"
                  style={[styles.dot, { backgroundColor: i === tab ? "#211b10" : "#837F74" }]}
                />
              </Pressable>
            ))}
          </View>
          <View pointerEvents="none" style={styles.hair} />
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
    gap: 8,
    paddingHorizontal: 8,
    overflow: "visible",
  },
  pager: {
    width: PAGER_WIDTH,
    height: PAGER_HEIGHT,
    borderRadius: RADIUS,
    backgroundColor: GLASS_FILL,
    overflow: "visible",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 9 },
  },
  hair: {
    ...StyleSheet.absoluteFill,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: GLASS_HAIR,
    borderTopColor: GLASS_HIGHLIGHT,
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
    borderRadius: RADIUS,
    backgroundColor: GOLD_68,
    borderWidth: 1,
    borderColor: GOLD_RIM,
    overflow: "hidden",
  },
  spec: {
    position: "absolute",
    top: 0,
    left: 1,
    right: 1,
    height: 1,
    backgroundColor: "rgba(255, 255, 255, 0.54)",
  },
  shade: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: "rgba(111, 85, 36, 0.25)",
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
