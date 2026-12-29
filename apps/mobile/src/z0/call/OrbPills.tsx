/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import * as Haptics from "expo-haptics";
import { Pressable, ScrollView } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import type { VoiceOrbOption } from "../orb-style";
import type { KitTheme } from "../voice-lanes-host";

const ORB_LABELS: Record<VoiceOrbOption, string> = {
  "jarvis-orb": "Jarvis",
  "ice-orb": "Ice",
  "thinking-orbs": "Lanes",
  classic: "Classic",
};

function selectionHaptic(reducedMotion: boolean): void {
  if (!reducedMotion) void Haptics.selectionAsync().catch(() => {});
}

export function OrbStylePills({
  options,
  selected,
  reducedMotion,
  onSelect,
}: {
  options: readonly VoiceOrbOption[];
  selected: VoiceOrbOption;
  reducedMotion: boolean;
  onSelect(orb: VoiceOrbOption): void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const muted = themeVariables["--color-foreground-muted"];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ maxHeight: 46, flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 4, alignItems: "center" }}
    >
      {options.map((option) => {
        const active = option === selected;
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              selectionHaptic(reducedMotion);
              onSelect(option);
            }}
            style={{
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? primary : border,
              backgroundColor: active ? primary : themeColorWithAlpha(cardBg, 0.72),
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <Text className="text-xs font-t3-bold" style={{ color: active ? primaryFg : muted }}>
              {ORB_LABELS[option]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function OrbThemePills({
  themes,
  followAppTheme,
  selected,
  reducedMotion,
  onSelect,
}: {
  themes: readonly KitTheme[];
  followAppTheme: boolean;
  selected: KitTheme;
  reducedMotion: boolean;
  onSelect(theme: KitTheme | "auto"): void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const primary = themeVariables["--color-primary"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ maxHeight: 46, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 4, alignItems: "center" }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: followAppTheme }}
        onPress={() => {
          selectionHaptic(reducedMotion);
          onSelect("auto");
        }}
        style={{
          minHeight: 44,
          minWidth: 44,
          justifyContent: "center",
          borderRadius: 999,
          borderWidth: 1,
          borderColor: followAppTheme ? primary : border,
          backgroundColor: followAppTheme
            ? themeColorWithAlpha(primary, 0.22)
            : themeColorWithAlpha(cardBg, 0.65),
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      >
        <Text
          className="text-xs font-t3-bold"
          style={{ color: followAppTheme ? foreground : muted }}
        >
          Auto theme
        </Text>
      </Pressable>

      {themes.map((theme) => {
        const active = !followAppTheme && theme === selected;
        return (
          <Pressable
            key={theme}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              selectionHaptic(reducedMotion);
              onSelect(theme);
            }}
            style={{
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? primary : border,
              backgroundColor: active
                ? themeColorWithAlpha(primary, 0.22)
                : themeColorWithAlpha(cardBg, 0.65),
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          >
            <Text
              className="text-xs"
              style={{
                color: active ? foreground : muted,
                fontWeight: active ? "700" : "500",
              }}
            >
              {theme}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
