/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { resolveVelocityScrub } from "@t3tools/z0-gestures/velocity-scrub";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { z0Haptics } from "../gestures/z0Haptics";
import { colorWithAlphaHex } from "../glass/windowGlass";
import type { VoiceOrbOption } from "../orb-style";
import type { KitTheme } from "../voice-lanes-host";

const ORB_LABELS: Record<VoiceOrbOption, string> = {
  "jarvis-orb": "Jarvis",
  "ice-orb": "Ice",
  "thinking-orbs": "Lanes",
  classic: "Classic",
};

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
  const [scrubStartX, setScrubStartX] = useState<number | null>(null);
  const [scrubStartTs, setScrubStartTs] = useState(0);
  const [scrubStartIndex, setScrubStartIndex] = useState(0);

  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const muted = themeVariables["--color-foreground-muted"];

  const selectedIndex = Math.max(0, options.indexOf(selected));

  return (
    <View
      onTouchStart={(event) => {
        setScrubStartX(event.nativeEvent.pageX);
        setScrubStartTs(Date.now());
        setScrubStartIndex(selectedIndex);
      }}
      onTouchMove={(event) => {
        if (scrubStartX === null) return;
        const dx = event.nativeEvent.pageX - scrubStartX;
        const dtSec = Math.max(0.016, (Date.now() - scrubStartTs) / 1000);
        const result = resolveVelocityScrub({
          startIndex: scrubStartIndex,
          deltaPx: dx,
          count: options.length,
          velocityPxPerSec: dx / dtSec,
          previousIndex: selectedIndex,
          basePxPerStep: 52,
        });
        const nextOption = options[result.index];
        if (nextOption && result.crossedDetent) {
          z0Haptics.tick(reducedMotion);
          onSelect(nextOption);
        }
      }}
      onTouchEnd={() => setScrubStartX(null)}
    >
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
              onPress={() => onSelect(option)}
              style={{
                minHeight: 44,
                minWidth: 44,
                justifyContent: "center",
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? primary : border,
                backgroundColor: active ? primary : colorWithAlphaHex(cardBg, 0.72),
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
    </View>
  );
}

export function OrbThemePills({
  themes,
  followAppTheme,
  selected,
  onSelect,
}: {
  themes: readonly KitTheme[];
  followAppTheme: boolean;
  selected: KitTheme;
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
        onPress={() => onSelect("auto")}
        style={{
          minHeight: 44,
          minWidth: 44,
          justifyContent: "center",
          borderRadius: 999,
          borderWidth: 1,
          borderColor: followAppTheme ? primary : border,
          backgroundColor: followAppTheme
            ? colorWithAlphaHex(primary, 0.22)
            : colorWithAlphaHex(cardBg, 0.65),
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
            onPress={() => onSelect(theme)}
            style={{
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? primary : border,
              backgroundColor: active
                ? colorWithAlphaHex(primary, 0.22)
                : colorWithAlphaHex(cardBg, 0.65),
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
