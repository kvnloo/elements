/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { flattenThemeColor, themeColorWithContrast } from "../../lib/mobileTheme";
import { tintedPrimaryBadge } from "../../lib/surfaceContrast";
import { useHomeExtraFilters } from "../filters/homeFilterStore";
import { z0Haptics } from "../gestures/z0Haptics";
import { GlassScrim } from "../glass/GlassScrimView";
import { glassTextBackdrops } from "../glass/glassTextBackdrops";
import { glassTextPlateStyle } from "../glass/glassTextScrim";
import { useGlassTextPlate } from "../glass/useGlassTextPlate";
import {
  filterHermesConversations,
  formatHermesConversationTitle,
  formatHermesRelativeAge,
  useHermesChats,
} from "./useHermesChats";

const INITIAL_UNFILTERED_COUNT = 6;

/**
 * Surfaces multi-profile Hermes conversations (`tek`, `poteto`, `pc`, `matt`, `director`, `default`)
 * directly inside the unified Home feed, obeying the exact same bottom search bar and Device/Harness/Bot/Status
 * filters as T3 threads.
 */
export function HermesHomeSection(props: {
  readonly environmentId: EnvironmentId | null;
  readonly environmentLabel: string;
  readonly searchQuery: string;
}) {
  const navigation = useNavigation();
  const extraFilters = useHomeExtraFilters();
  const { conversations } = useHermesChats(props.environmentId, props.environmentLabel);
  const {
    themeVariables: theme,
    themeAppearance,
    glassTextScrim,
    glassRootColor,
  } = useAppearancePreferences();
  // Clear leaves cards fully see-through, so row text gets its own compact plate.
  const rowPlateColor = useGlassTextPlate("pane");
  const [expanded, setExpanded] = useState(false);

  const matching = filterHermesConversations(conversations, {
    searchQuery: props.searchQuery,
    harness: extraFilters.harness,
    bot: extraFilters.bot,
    status: extraFilters.status,
  });

  if (matching.length === 0) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const cardBg = theme["--color-grouped-card"];
  const flatCard = flattenThemeColor(cardBg, screenBg);
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const badge = tintedPrimaryBadge(theme, screenBg, flatCard);
  // Glass: judge text on what it really lands on (plate over card over root over the wallpaper
  // extremes), not on a flattened opaque card. Solid mode keeps the flat-card math unchanged.
  const headerBackdrops = glassTextBackdrops({
    root: glassRootColor,
    screen: theme["--color-screen"],
    plate: glassTextScrim,
  });
  const rowBackdrops = glassTextBackdrops({
    root: glassRootColor,
    screen: theme["--color-screen"],
    surface: cardBg,
    plate: rowPlateColor,
  });
  const primaryText = themeColorWithContrast(
    theme["--color-primary-text"],
    headerBackdrops ?? flatCard,
    4.5,
  );
  const foreground = themeColorWithContrast(
    theme["--color-foreground"],
    rowBackdrops ?? flatCard,
    4.5,
  );
  const muted = themeColorWithContrast(
    theme["--color-foreground-muted"],
    rowBackdrops ?? flatCard,
    rowBackdrops ? 4.5 : 3.2,
  );
  const headerMuted = headerBackdrops
    ? themeColorWithContrast(theme["--color-foreground-muted"], headerBackdrops, 4.5)
    : muted;
  const rowPlate = glassTextPlateStyle(rowPlateColor, "inline");
  const border = theme["--color-border"];

  const showAll =
    expanded ||
    extraFilters.harness === "hermes" ||
    extraFilters.bot !== null ||
    props.searchQuery.trim().length > 0;
  const visible = showAll ? matching : matching.slice(0, INITIAL_UNFILTERED_COUNT);

  return (
    <View testID="hermes-home-section" style={{ paddingHorizontal: 14, paddingTop: 10, gap: 6 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 4,
          paddingBottom: 2,
        }}
      >
        <GlassScrim scrim={glassTextScrim} shape="pill" align="auto">
          <Text
            style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: headerMuted }}
          >
            HERMES · {matching.length}
          </Text>
        </GlassScrim>
        {!showAll && matching.length > INITIAL_UNFILTERED_COUNT ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show all ${matching.length} Hermes chats`}
            // 44dp touch target; the negative margin keeps the header row as tight as before.
            style={{ minHeight: 44, justifyContent: "center", marginVertical: -14 }}
            onPress={() => {
              z0Haptics.tick();
              setExpanded(true);
            }}
          >
            <GlassScrim scrim={glassTextScrim} shape="pill" align="auto">
              <Text style={{ fontSize: 12, fontWeight: "600", color: primaryText }}>
                Show all ({matching.length})
              </Text>
            </GlassScrim>
          </Pressable>
        ) : expanded && extraFilters.harness !== "hermes" && extraFilters.bot === null ? (
          <Pressable
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: "center", marginVertical: -14 }}
            onPress={() => {
              z0Haptics.tick();
              setExpanded(false);
            }}
          >
            <GlassScrim scrim={glassTextScrim} shape="pill" align="auto">
              <Text style={{ fontSize: 12, fontWeight: "600", color: headerMuted }}>Show fewer</Text>
            </GlassScrim>
          </Pressable>
        ) : null}
      </View>

      {visible.map((conv) => {
        const title = formatHermesConversationTitle(conv);
        const age = formatHermesRelativeAge(conv.lastActivityAt);
        return (
          <Pressable
            key={conv.sessionKey}
            testID={`hermes-chat-row-${conv.profile}`}
            accessibilityRole="button"
            accessibilityLabel={`${title}, Hermes ${conv.profile} ${conv.platform}`}
            onPress={() => {
              z0Haptics.tick();
              navigation.navigate("Z0HermesChat", {
                environmentId: String(conv.environmentId),
                sessionKey: conv.sessionKey,
                title,
                profile: conv.profile,
                platform: conv.platform,
              });
            }}
            style={({ pressed }) => ({
              borderRadius: 16,
              borderWidth: 1,
              borderColor: border,
              backgroundColor: cardBg,
              paddingHorizontal: 14,
              paddingVertical: 11,
              gap: 3,
              opacity: pressed ? 0.78 : 1,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 6,
                  backgroundColor: badge.background,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: "700", color: badge.text }}>
                  {conv.profile}
                </Text>
              </View>
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={
                  rowPlate
                    ? [{ flex: 1, fontSize: 15, fontWeight: "600", color: foreground }, rowPlate]
                    : { flex: 1, fontSize: 15, fontWeight: "600", color: foreground }
                }
              >
                {title}
              </Text>
              {conv.running ? (
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: primary,
                  }}
                />
              ) : null}
              <Text
                style={
                  rowPlate ? [{ fontSize: 11, color: muted }, rowPlate] : { fontSize: 11, color: muted }
                }
              >
                {age}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={
                rowPlate
                  ? [{ fontSize: 12, color: muted }, glassTextPlateStyle(rowPlateColor, "block")]
                  : { fontSize: 12, color: muted }
              }
            >
              Hermes · {conv.platform}
              {conv.latestMessagePreview ? ` · ${conv.latestMessagePreview}` : ""}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
