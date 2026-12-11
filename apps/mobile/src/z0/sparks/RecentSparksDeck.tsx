/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { SparkItem, SparkSource } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useHardwareBack } from "../../lib/backHandler";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  SPARK_GOLD_DARK,
  SPARK_GOLD_LIGHT,
  availableSparkSources,
  filterSparksBySource,
  formatSparkMediaBadge,
  formatSparkRelativeAge,
  formatSparkSourceLabel,
  isSafeSparkUrl,
  resolveSparkPrompts,
  sparkSourceBrand,
} from "./sparksHelpers";
import { sanitizeSparkText } from "./sparkText";

export interface RecentSparksDeckProps {
  readonly open: boolean;
  readonly sparks: ReadonlyArray<SparkItem>;
  readonly activeSparkId: string | null;
  readonly onCreateFromSpark: (spark: SparkItem, starterPrompt?: string) => void;
  readonly onExcludeSpark: (sparkId: string) => void;
  readonly onLaunchSetup?: () => void;
  readonly onClose: () => void;
}

/**
 * Full opaque Plane-C Sparks Deck with swipeable media cards, thumb-zone source filters,
 * Passport-grounded starter chips, external link launch, and 1-tap exclusion.
 */
export function RecentSparksDeck(props: RecentSparksDeckProps) {
  const insets = useSafeAreaInsets();
  const { width: viewportWidth } = useWindowDimensions();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const [selectedSource, setSelectedSource] = useState<SparkSource | "all">("all");

  useHardwareBack(props.open, () => {
    props.onClose();
    return true;
  });

  const sources = useMemo(() => availableSparkSources(props.sparks), [props.sparks]);
  const effectiveSource =
    selectedSource === "all" || sources.includes(selectedSource) ? selectedSource : "all";
  const visibleSparks = useMemo(
    () => filterSparksBySource(props.sparks, effectiveSource),
    [props.sparks, effectiveSource],
  );

  if (!props.open) return null;

  const dark = themeAppearance === "dark";
  // Strictly opaque Plane C overlay surface so Home rows never bleed through frosted glass.
  const sheetBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");
  const cardBg = flattenThemeColor(theme["--color-secondary"], sheetBg);
  const border = theme["--color-border"];
  const foreground = themeColorWithContrast(theme["--color-foreground"], sheetBg, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], sheetBg, 3.2);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const goldFg = dark ? "#111111" : "#ffffff";

  const cardWidth = Math.max(280, Math.min(356, viewportWidth - 36));
  const cardGap = 12;

  return (
    <OverlayPortal>
      <View
        testID="recent-sparks-deck"
        collapsable={false}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          justifyContent: "flex-end",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close recent sparks"
          onPress={props.onClose}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: dark ? "rgba(0, 0, 0, 0.62)" : "rgba(0, 0, 0, 0.32)",
          }}
        />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: sheetBg,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderTopWidth: 1,
            borderLeftWidth: 1,
            borderRightWidth: 1,
            borderColor: border,
            maxHeight: "88%",
            paddingTop: 10,
            paddingBottom: Math.max(insets.bottom, 14) + 6,
          }}
        >
          <View
            style={{
              width: 36,
              height: 4,
              borderRadius: 2,
              backgroundColor: themeColorWithAlpha(foreground, 0.22),
              alignSelf: "center",
              marginBottom: 10,
            }}
          />

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 18,
              paddingBottom: 12,
              borderBottomWidth: 1,
              borderBottomColor: border,
              gap: 10,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 17, fontWeight: "700", color: foreground }}>
                Recent sparks · {visibleSparks.length}
              </Text>
              <Text style={{ fontSize: 12, color: gold }}>
                What does this inspire you to create?
              </Text>
            </View>
            {props.onLaunchSetup ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Guided Sparks setup"
                onPress={() => {
                  z0Haptics.tick();
                  props.onClose();
                  props.onLaunchSetup?.();
                }}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 10,
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: gold }}>Setup</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close recent sparks"
              onPress={props.onClose}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: cardBg,
              }}
            >
              <SymbolView name="xmark" size={15} tintColor={foreground} type="monochrome" />
            </Pressable>
          </View>

          {visibleSparks.length === 0 ? (
            <View style={{ padding: 28, alignItems: "center", gap: 6 }}>
              <Text style={{ fontSize: 15, fontWeight: "600", color: foreground }}>
                No sparks in this source
              </Text>
              <Text style={{ fontSize: 13, color: muted }}>
                Switch source filters below to view your other sparks.
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              snapToInterval={cardWidth + cardGap}
              snapToAlignment="start"
              contentContainerStyle={{
                paddingHorizontal: 18,
                paddingVertical: 14,
                gap: cardGap,
              }}
            >
              {visibleSparks.map((spark) => {
                const brand = sparkSourceBrand(spark.source);
                const age = formatSparkRelativeAge(spark.interactedAt);
                const mediaBadge = formatSparkMediaBadge(spark.mediaKind, spark.durationLabel);
                const starters = resolveSparkPrompts(spark);
                const selected = props.activeSparkId === spark.id;
                const safeUrl = isSafeSparkUrl(spark.url) ? spark.url : null;

                return (
                  <View
                    key={spark.id}
                    testID={`spark-deck-card-${spark.id}`}
                    style={{
                      width: cardWidth,
                      borderRadius: 20,
                      borderWidth: selected ? 1.5 : 1,
                      borderColor: selected ? gold : border,
                      backgroundColor: cardBg,
                      overflow: "hidden",
                    }}
                  >
                    {spark.thumbnailUrl ? (
                      <Image
                        source={{ uri: spark.thumbnailUrl }}
                        contentFit="cover"
                        style={{ width: "100%", height: 164 }}
                      />
                    ) : (
                      <View
                        style={{
                          width: "100%",
                          height: 112,
                          padding: 16,
                          justifyContent: "space-between",
                          backgroundColor: themeColorWithAlpha(brand.color, dark ? 0.2 : 0.1),
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <View
                            style={{
                              minWidth: 26,
                              height: 26,
                              paddingHorizontal: 7,
                              borderRadius: 8,
                              backgroundColor: brand.color,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 12, fontWeight: "700", color: brand.onColor }}>
                              {brand.mark}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 12, fontWeight: "600", color: foreground }}>
                            {mediaBadge}
                          </Text>
                        </View>
                        {sanitizeSparkText(spark.snippet) ? (
                          <Text
                            numberOfLines={2}
                            ellipsizeMode="tail"
                            style={{ fontSize: 14, lineHeight: 19, color: foreground }}
                          >
                            {sanitizeSparkText(spark.snippet)}
                          </Text>
                        ) : null}
                      </View>
                    )}

                    <View style={{ padding: 14, gap: 10 }}>
                      <Text numberOfLines={1} style={{ fontSize: 12, color: muted }}>
                        {formatSparkSourceLabel(spark.source)}
                        {spark.author ? ` · ${spark.author}` : ""}
                        {age ? ` · ${age}` : ""}
                        {` · ${mediaBadge}`}
                      </Text>

                      <Text
                        numberOfLines={2}
                        ellipsizeMode="tail"
                        style={{
                          fontSize: 16,
                          fontWeight: "700",
                          lineHeight: 22,
                          color: foreground,
                        }}
                      >
                        {sanitizeSparkText(spark.title)}
                      </Text>

                      {spark.thumbnailUrl && sanitizeSparkText(spark.snippet) ? (
                        <Text
                          numberOfLines={2}
                          ellipsizeMode="tail"
                          style={{ fontSize: 14, lineHeight: 20, color: muted }}
                        >
                          {sanitizeSparkText(spark.snippet)}
                        </Text>
                      ) : null}

                      <View style={{ gap: 6 }}>
                        {starters.map((starter) => (
                          <Pressable
                            key={starter}
                            accessibilityRole="button"
                            accessibilityLabel={`Create from spark: ${starter}`}
                            onPress={() => {
                              z0Haptics.confirm();
                              props.onCreateFromSpark(spark, starter);
                              props.onClose();
                            }}
                            style={({ pressed }) => ({
                              minHeight: 44,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: themeColorWithAlpha(gold, 0.45),
                              backgroundColor: sheetBg,
                              paddingHorizontal: 12,
                              justifyContent: "center",
                              opacity: pressed ? 0.72 : 1,
                            })}
                          >
                            <Text
                              numberOfLines={1}
                              ellipsizeMode="tail"
                              style={{ fontSize: 14, fontWeight: "500", color: foreground }}
                            >
                              {starter}
                            </Text>
                          </Pressable>
                        ))}
                      </View>

                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 8,
                          paddingTop: 2,
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Create from ${spark.title}`}
                          onPress={() => {
                            z0Haptics.confirm();
                            props.onCreateFromSpark(spark);
                            props.onClose();
                          }}
                          style={({ pressed }) => ({
                            flex: 1,
                            minHeight: 44,
                            borderRadius: 12,
                            backgroundColor: gold,
                            alignItems: "center",
                            justifyContent: "center",
                            paddingHorizontal: 12,
                            opacity: pressed ? 0.8 : 1,
                          })}
                        >
                          <Text style={{ fontSize: 14, fontWeight: "700", color: goldFg }}>
                            Create from this
                          </Text>
                        </Pressable>

                        {safeUrl ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${spark.title} in browser`}
                            onPress={() => {
                              z0Haptics.tick();
                              void Linking.openURL(safeUrl);
                            }}
                            style={({ pressed }) => ({
                              minHeight: 44,
                              paddingHorizontal: 12,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: border,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              opacity: pressed ? 0.7 : 1,
                            })}
                          >
                            <Text style={{ fontSize: 13, fontWeight: "600", color: foreground }}>
                              Open
                            </Text>
                            <SymbolView
                              name="arrow.up.right"
                              size={13}
                              tintColor={foreground}
                              type="monochrome"
                            />
                          </Pressable>
                        ) : null}

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Hide ${spark.title}`}
                          onPress={() => {
                            z0Haptics.tick();
                            props.onExcludeSpark(spark.id);
                          }}
                          style={({ pressed }) => ({
                            minWidth: 44,
                            minHeight: 44,
                            borderRadius: 12,
                            borderWidth: 1,
                            borderColor: border,
                            alignItems: "center",
                            justifyContent: "center",
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <SymbolView
                            name="eye.slash"
                            size={15}
                            tintColor={muted}
                            type="monochrome"
                          />
                        </Pressable>
                      </View>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 18,
              paddingTop: 6,
              paddingBottom: 2,
              gap: 8,
            }}
          >
            {(["all", ...sources] as const).map((source) => {
              const isSelected = effectiveSource === source;
              const label = source === "all" ? "All" : formatSparkSourceLabel(source);
              return (
                <Pressable
                  key={source}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    z0Haptics.tick();
                    setSelectedSource(source);
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    paddingHorizontal: 14,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: isSelected ? gold : border,
                    backgroundColor: isSelected ? gold : cardBg,
                    justifyContent: "center",
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: isSelected ? "700" : "500",
                      color: isSelected ? goldFg : foreground,
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </OverlayPortal>
  );
}
