/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";

export interface ActiveFilterPill {
  readonly id: string;
  readonly label: string;
  readonly onRemove: () => void;
}

export function ActiveFilterStrip(props: {
  readonly pills: ReadonlyArray<ActiveFilterPill>;
  readonly onClearAll: () => void;
}) {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  if (props.pills.length === 0) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const surface = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");
  const primaryText = themeColorWithContrast(theme["--color-primary-text"], surface, 4.5);
  const muted = themeColorWithContrast(theme["--color-foreground-muted"], surface, 3.2);
  const border = theme["--color-border"];

  return (
    <View testID="active-filter-strip" style={{ marginBottom: 6 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 6, alignItems: "center", paddingHorizontal: 2 }}
      >
        {props.pills.map((pill) => (
          <Pressable
            key={pill.id}
            accessibilityRole="button"
            accessibilityLabel={`Remove filter ${pill.label}`}
            onPress={() => {
              z0Haptics.tick();
              pill.onRemove();
            }}
            style={({ pressed }) => ({
              minHeight: 30,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: themeColorWithAlpha(primary, 0.55),
              backgroundColor: surface,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: primaryText }}>
              {pill.label}
            </Text>
            <SymbolView name="xmark" size={10} tintColor={primaryText} type="monochrome" />
          </Pressable>
        ))}
        {props.pills.length > 1 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear all filters"
            onPress={() => {
              z0Haptics.tick();
              props.onClearAll();
            }}
            style={({ pressed }) => ({
              minHeight: 30,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: border,
              backgroundColor: surface,
              justifyContent: "center",
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: muted }}>Clear</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}
