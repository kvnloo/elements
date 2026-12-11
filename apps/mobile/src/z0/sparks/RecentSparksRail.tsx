/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { EnvironmentId, SparkItem } from "@t3tools/contracts";
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { setComposerDraftText } from "../../state/use-composer-drafts";
import { HOME_COMPOSER_DRAFT_KEY } from "../composer/homeComposerIntent";
import { useHomeExtraFilters } from "../filters/homeFilterStore";
import { z0Haptics } from "../gestures/z0Haptics";
import { useLaunchVisualOnboarding } from "../onboarding/Z0OnboardingLauncher";
import { RecentSparksDeck } from "./RecentSparksDeck";
import { clearActiveSpark, selectActiveSpark, useActiveSpark } from "./sparkContextStore";
import {
  SPARK_GOLD_DARK,
  SPARK_GOLD_LIGHT,
  formatSparkMediaBadge,
  formatSparkRelativeAge,
  formatSparkSourceLabel,
  sparkSourceBrand,
} from "./sparksHelpers";
import { sanitizeSparkText } from "./sparkText";
import { useRecentSparks } from "./useRecentSparks";

const RAIL_CARD_WIDTH = 264;
const RAIL_CARD_GAP = 12;

/**
 * Living "Recent Sparks -> What does this inspire you to create?" rail at the top of Home.
 * Auto-hides while search or narrowing filters are active; offers compact guided setup when empty.
 */
export function RecentSparksRail(props: {
  readonly environmentId: EnvironmentId | null;
  readonly searchQuery: string;
  readonly hasNarrowedFilters?: boolean;
}) {
  const extraFilters = useHomeExtraFilters();
  const activeSpark = useActiveSpark();
  const [deckOpen, setDeckOpen] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const { sparks, isPending, excludeSpark } = useRecentSparks(props.environmentId);
  const { launchOnboarding, launching, canLaunch } = useLaunchVisualOnboarding(props.environmentId);

  const narrowed =
    props.searchQuery.trim().length > 0 ||
    props.hasNarrowedFilters === true ||
    extraFilters.harness !== null ||
    extraFilters.bot !== null ||
    extraFilters.status !== "all";

  if (narrowed) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const cardBg = theme["--color-grouped-card"];
  const flatCard = flattenThemeColor(cardBg, screenBg);
  const foreground = themeColorWithContrast(theme["--color-foreground"], flatCard, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], flatCard, 3.2);
  const border = theme["--color-border"];
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const goldFg = dark ? "#111111" : "#ffffff";

  const handleCreateFromSpark = (spark: SparkItem, starterPrompt?: string) => {
    selectActiveSpark(spark, starterPrompt);
    if (starterPrompt?.trim()) {
      setComposerDraftText(HOME_COMPOSER_DRAFT_KEY, starterPrompt.trim());
    }
  };

  const handleExcludeSpark = (sparkId: string) => {
    if (activeSpark?.id === sparkId) clearActiveSpark();
    excludeSpark(sparkId);
  };

  if (sparks.length === 0) {
    if (isPending || onboardingDismissed || !canLaunch) return null;
    return (
      <View
        testID="onboarding-entry-card"
        style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: 4 }}
      >
        <View
          style={{
            minHeight: 54,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: themeColorWithAlpha(gold, 0.55),
            backgroundColor: cardBg,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 14,
            paddingRight: 4,
            gap: 10,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Set up your sparks and private vault"
            disabled={launching}
            onPress={() => {
              z0Haptics.tick();
              void launchOnboarding();
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 48,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              opacity: launching ? 0.55 : pressed ? 0.72 : 1,
            })}
          >
            <SymbolView name="star.fill" size={16} tintColor={gold} type="monochrome" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ fontSize: 15, fontWeight: "600", color: foreground }}
              >
                Set up your sparks & private vault
              </Text>
              <Text numberOfLines={1} style={{ fontSize: 12, color: muted }}>
                {launching ? "Starting guided setup…" : "Guided visual setup in chat"}
              </Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss sparks setup card"
            onPress={() => {
              z0Haptics.tick();
              setOnboardingDismissed(true);
            }}
            style={({ pressed }) => ({
              width: 46,
              height: 46,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <SymbolView name="xmark" size={14} tintColor={muted} type="monochrome" />
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View testID="recent-sparks-rail" style={{ paddingTop: 6, paddingBottom: 6, gap: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 18,
          paddingRight: 10,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: "600", color: muted }}>Recent sparks</Text>
        <Pressable
          testID="recent-sparks-all-button"
          accessibilityRole="button"
          accessibilityLabel={`Open all ${sparks.length} recent sparks`}
          onPress={() => {
            z0Haptics.tick();
            setDeckOpen(true);
          }}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 8,
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            opacity: pressed ? 0.68 : 1,
          })}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: gold }}>All sparks</Text>
          <SymbolView name="chevron.right" size={13} tintColor={gold} type="monochrome" />
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={RAIL_CARD_WIDTH + RAIL_CARD_GAP}
        snapToAlignment="start"
        contentContainerStyle={{ paddingHorizontal: 14, gap: RAIL_CARD_GAP }}
      >
        {sparks.slice(0, 12).map((spark) => {
          const brand = sparkSourceBrand(spark.source);
          const age = formatSparkRelativeAge(spark.interactedAt);
          const mediaBadge = formatSparkMediaBadge(spark.mediaKind, spark.durationLabel);
          const isSelected = activeSpark?.id === spark.id;

          return (
            <View
              key={spark.id}
              testID={`spark-rail-card-${spark.id}`}
              style={{
                width: RAIL_CARD_WIDTH,
                borderRadius: 18,
                borderWidth: isSelected ? 1.5 : 1,
                borderColor: isSelected ? gold : border,
                backgroundColor: cardBg,
                overflow: "hidden",
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect spark: ${spark.title}`}
                onPress={() => {
                  z0Haptics.tick();
                  selectActiveSpark(spark);
                  setDeckOpen(true);
                }}
              >
                {spark.thumbnailUrl ? (
                  <Image
                    source={{ uri: spark.thumbnailUrl }}
                    contentFit="cover"
                    style={{ width: "100%", height: 112 }}
                  />
                ) : (
                  <View
                    style={{
                      width: "100%",
                      height: 86,
                      paddingHorizontal: 12,
                      paddingVertical: 10,
                      justifyContent: "space-between",
                      backgroundColor: themeColorWithAlpha(brand.color, dark ? 0.2 : 0.1),
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <View
                        style={{
                          minWidth: 22,
                          height: 22,
                          paddingHorizontal: 5,
                          borderRadius: 6,
                          backgroundColor: brand.color,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: brand.onColor }}>
                          {brand.mark}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12, fontWeight: "500", color: foreground }}>
                        {mediaBadge}
                      </Text>
                    </View>
                    {sanitizeSparkText(spark.snippet) ? (
                      <Text
                        numberOfLines={2}
                        ellipsizeMode="tail"
                        style={{ fontSize: 13, lineHeight: 17, color: foreground }}
                      >
                        {sanitizeSparkText(spark.snippet)}
                      </Text>
                    ) : null}
                  </View>
                )}
              </Pressable>

              <View style={{ padding: 12, gap: 6 }}>
                <Text numberOfLines={1} style={{ fontSize: 12, color: muted }}>
                  {brand.mark} {formatSparkSourceLabel(spark.source)}
                  {age ? ` · ${age}` : ""}
                </Text>

                <Text
                  numberOfLines={2}
                  ellipsizeMode="tail"
                  style={{ fontSize: 15, fontWeight: "600", lineHeight: 20, color: foreground }}
                >
                  {sanitizeSparkText(spark.title)}
                </Text>

                <Text numberOfLines={1} style={{ fontSize: 12, color: gold }}>
                  What does this inspire you to create?
                </Text>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Create from ${spark.title}`}
                  onPress={() => {
                    z0Haptics.confirm();
                    handleCreateFromSpark(spark);
                  }}
                  style={({ pressed }) => ({
                    marginTop: 2,
                    minHeight: 44,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: gold,
                    backgroundColor: isSelected ? gold : "transparent",
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 12,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "600",
                      color: isSelected ? goldFg : gold,
                    }}
                  >
                    {isSelected ? "Selected in composer" : "Create from this"}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>

      <RecentSparksDeck
        open={deckOpen}
        sparks={sparks}
        activeSparkId={activeSpark?.id ?? null}
        onCreateFromSpark={handleCreateFromSpark}
        onExcludeSpark={handleExcludeSpark}
        onLaunchSetup={canLaunch ? () => void launchOnboarding() : undefined}
        onClose={() => setDeckOpen(false)}
      />
    </View>
  );
}
