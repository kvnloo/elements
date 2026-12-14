import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { SegmentedControl } from "../../../../components/ui/SegmentedControl";
import {
  getMobileThemePreviewColors,
  MOBILE_THEME_OPTIONS,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeMode,
} from "../../../../lib/mobileTheme";
import type { MessageResolver } from "../../../../i18n/messages";
import { cn } from "../../../../lib/cn";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";
import {
  THEME_TILE_MAX_LABEL_LINES,
  THEME_TILE_MIN_HEIGHT_DP,
  themeTileBasisPercent,
  themeTileColumns,
} from "../themeTileLayout";

const THEME_NAMES: Readonly<Record<string, string | Msg>> = {
  grove: msg({ context: "color theme name" })`Grove`,
  ocean: msg({ context: "color theme name" })`Ocean`,
  ember: msg({ context: "color theme name" })`Ember`,
  iris: msg({ context: "color theme name" })`Iris`,
};

function themeName(
  theme: { readonly id: string; readonly label: string },
  resolve: MessageResolver,
) {
  const name = THEME_NAMES[theme.id];
  return name === undefined ? theme.label : resolve(name);
}

const APPEARANCE_MODES: ReadonlyArray<{
  readonly id: MobileThemeMode;
  readonly label: string | Msg;
}> = [
  { id: "system", label: msg({ context: "appearance follows the system" })`System` },
  { id: "light", label: msg({ context: "light appearance" })`Light` },
  { id: "dark", label: msg({ context: "dark appearance" })`Dark` },
];

function resolveSwatchColors(
  themeId: MobileThemeId,
  appearance: MobileThemeAppearance,
  palettes: Pick<
    ReturnType<typeof useAppearancePreferences>,
    "systemColorPalettes" | "desktopColorPalettes"
  >,
) {
  const palette =
    themeId === "desktop"
      ? palettes.desktopColorPalettes?.[appearance]
      : themeId === "material-you"
        ? palettes.systemColorPalettes?.[appearance]
        : undefined;
  return palette
    ? { canvas: palette.surface, accent: palette.primary }
    : getMobileThemePreviewColors(themeId, appearance);
}

/** One flat two-tone dot: canvas on the left, accent on the right. No gradients to redraw. */
function Swatch(props: { readonly canvas: string; readonly accent: string }) {
  return (
    <View className="size-9 flex-row overflow-hidden rounded-full border border-border">
      <View className="flex-1" style={{ backgroundColor: props.canvas }} />
      <View className="flex-1" style={{ backgroundColor: props.accent }} />
    </View>
  );
}

function ThemeTile(props: {
  readonly basis: `${number}%`;
  readonly canvas: string;
  readonly accent: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly selected: boolean;
  readonly a11yLabel: string;
}) {
  return (
    <Pressable
      accessibilityLabel={props.a11yLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, selected: props.selected }}
      className={cn(
        "flex-1 items-center justify-center gap-1 rounded-2xl border px-1 py-2 active:opacity-70",
        props.selected ? "border-primary bg-subtle" : "border-transparent",
      )}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{ flexBasis: props.basis, minHeight: THEME_TILE_MIN_HEIGHT_DP }}
    >
      <Swatch accent={props.accent} canvas={props.canvas} />
      <Text
        className={cn("text-xs", props.selected ? "font-t3-bold" : "text-foreground-muted")}
        numberOfLines={THEME_TILE_MAX_LABEL_LINES}
        style={{ textAlign: "center" }}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  return <Text className="px-2 text-sm font-t3-medium text-foreground-muted">{children}</Text>;
}

export function ThemeAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const {
    isReady,
    setThemeIdForAppearance,
    setThemeIdForBothAppearances,
    setThemeMode,
    themeAppearance,
    themeIds,
    themeMode,
    systemColorsAvailable,
    desktopColorPalettes,
    systemColorPalettes,
    windowGlassAvailable,
  } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const basis = themeTileBasisPercent(themeTileColumns(fontScale));
  const palettes = { systemColorPalettes, desktopColorPalettes };
  const [splitOpen, setSplitOpen] = useState(themeIds.light !== themeIds.dark);
  const themes = MOBILE_THEME_OPTIONS.filter(
    (theme) =>
      (theme.id !== "material-you" || systemColorsAvailable) &&
      (theme.id !== "desktop" || windowGlassAvailable || desktopColorPalettes !== null),
  );

  const rail = (
    appearance: MobileThemeAppearance,
    selectedId: MobileThemeId,
    onSelect: (id: MobileThemeId) => void,
    suffix: string,
  ) => (
    <View className="flex-row flex-wrap gap-1">
      {themes.map((theme) => {
        const colors = resolveSwatchColors(theme.id, appearance, palettes);
        const label = themeName(theme, m);
        return (
          <ThemeTile
            a11yLabel={`${label} theme${suffix}`}
            accent={colors.accent}
            basis={basis}
            canvas={colors.canvas}
            disabled={!isReady}
            key={theme.id}
            label={label}
            onPress={() => onSelect(theme.id)}
            selected={theme.id === selectedId}
          />
        );
      })}
    </View>
  );

  return (
    <View className="gap-5">
      <View className="gap-2">
        <SectionLabel>{gt`Color scheme`}</SectionLabel>
        <SegmentedControl
          onSelect={setThemeMode}
          options={APPEARANCE_MODES.map((mode) => ({ value: mode.id, label: m(mode.label) }))}
          role="button"
          selected={themeMode}
        />
      </View>

      <View className="gap-2">
        <SectionLabel>{gt`Theme`}</SectionLabel>
        {splitOpen ? (
          <View className="gap-2">
            <SectionLabel>{gt`Light`}</SectionLabel>
            {rail("light", themeIds.light, (id) => setThemeIdForAppearance("light", id), " light")}
            <SectionLabel>{gt`Dark`}</SectionLabel>
            {rail("dark", themeIds.dark, (id) => setThemeIdForAppearance("dark", id), " dark")}
          </View>
        ) : (
          rail(themeAppearance, themeIds[themeAppearance], setThemeIdForBothAppearances, "")
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: splitOpen }}
          className="justify-center px-2 active:opacity-70"
          style={{ minHeight: 48 }}
          onPress={() => {
            // Collapsing back to one theme keeps what the current appearance shows.
            if (splitOpen) setThemeIdForBothAppearances(themeIds[themeAppearance]);
            setSplitOpen(!splitOpen);
          }}
        >
          <Text className="text-sm text-primary-text">
            {splitOpen
              ? gt`Use one theme for light and dark`
              : gt`Pick separate light and dark themes`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
