/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { SparkItem } from "@t3tools/contracts";
import { Linking, Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  SPARK_GOLD_DARK,
  SPARK_GOLD_LIGHT,
  formatSparkSourceLabel,
  isSafeSparkUrl,
  sparkSourceBrand,
} from "./sparksHelpers";

const CHIP_ENTERING = FadeInDown.duration(140).reduceMotion(ReduceMotion.System);
const CHIP_EXITING = FadeOutDown.duration(110).reduceMotion(ReduceMotion.System);

/** Active Spark context bar anchored directly above the permanent Home composer. */
export function SparkContextChip(props: {
  readonly spark: SparkItem;
  readonly onClear: () => void;
}) {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const barBg = themeColorWithAlpha(
    flattenThemeColor(theme["--color-card-alt"], screenBg),
    dark ? 0.97 : 0.99,
  );
  const surface = flattenThemeColor(theme["--color-card-alt"], screenBg);
  const foreground = themeColorWithContrast(theme["--color-foreground"], surface, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], surface, 3.2);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const brand = sparkSourceBrand(props.spark.source);
  const sourceLabel = formatSparkSourceLabel(props.spark.source);
  const safeUrl = isSafeSparkUrl(props.spark.url) ? props.spark.url : null;

  return (
    <Animated.View
      entering={CHIP_ENTERING}
      exiting={CHIP_EXITING}
      testID="spark-context-chip"
      style={{
        marginBottom: 6,
        minHeight: 46,
        borderRadius: 16,
        borderWidth: 1.25,
        borderColor: gold,
        backgroundColor: barBg,
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 10,
        paddingRight: 2,
        gap: 8,
      }}
    >
      <View
        style={{
          minWidth: 24,
          height: 24,
          paddingHorizontal: 6,
          borderRadius: 8,
          backgroundColor: brand.color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: "700", color: brand.onColor }}>{brand.mark}</Text>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          safeUrl ? `Open ${sourceLabel} spark: ${props.spark.title}` : props.spark.title
        }
        disabled={!safeUrl}
        onPress={() => {
          if (!safeUrl) return;
          z0Haptics.tick();
          void Linking.openURL(safeUrl);
        }}
        style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}
      >
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{ fontSize: 13, fontWeight: "600", color: foreground }}
        >
          {props.spark.title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 11, color: gold }}>
          {sourceLabel} · What does this inspire you to create?
        </Text>
      </Pressable>

      <Pressable
        testID="spark-context-chip-clear"
        accessibilityRole="button"
        accessibilityLabel="Remove Spark context"
        onPress={() => {
          z0Haptics.tick();
          props.onClear();
        }}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <SymbolView name="xmark" size={14} tintColor={muted} type="monochrome" />
      </Pressable>
    </Animated.View>
  );
}
