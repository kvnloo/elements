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
import {
  filterHermesConversations,
  hermesChatsNotice,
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
  const { conversations, status } = useHermesChats(props.environmentId, props.environmentLabel);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const [expanded, setExpanded] = useState(false);

  const matching = filterHermesConversations(conversations, {
    searchQuery: props.searchQuery,
    harness: extraFilters.harness,
    bot: extraFilters.bot,
    status: extraFilters.status,
  });

  const notice = hermesChatsNotice(status);
  if (matching.length === 0 && notice === null) return null;

  if (matching.length === 0 && notice !== null) {
    return (
      <View testID="hermes-home-notice" style={{ paddingHorizontal: 18, paddingTop: 10 }}>
        <Text
          style={{
            fontSize: 12,
            color: themeColorWithContrast(
              theme["--color-foreground-muted"],
              theme["--color-grouped-card"],
              3.2,
            ),
          }}
        >
          HERMES · {notice}
        </Text>
      </View>
    );
  }

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const cardBg = theme["--color-grouped-card"];
  const flatCard = flattenThemeColor(cardBg, screenBg);
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const badge = tintedPrimaryBadge(theme, screenBg, flatCard);
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], flatCard, 4.5);
  const foreground = themeColorWithContrast(theme["--color-foreground"], flatCard, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], flatCard, 3.2);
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
        <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 0.7, color: muted }}>
          HERMES · {matching.length}
        </Text>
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
            <Text style={{ fontSize: 12, fontWeight: "600", color: primaryText }}>
              Show all ({matching.length})
            </Text>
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
            <Text style={{ fontSize: 12, fontWeight: "600", color: muted }}>Show fewer</Text>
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
                style={{ flex: 1, fontSize: 15, fontWeight: "600", color: foreground }}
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
              <Text style={{ fontSize: 11, color: muted }}>{age}</Text>
            </View>
            <Text numberOfLines={1} ellipsizeMode="tail" style={{ fontSize: 12, color: muted }}>
              Hermes · {conv.platform}
              {conv.latestMessagePreview ? ` · ${conv.latestMessagePreview}` : ""}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
