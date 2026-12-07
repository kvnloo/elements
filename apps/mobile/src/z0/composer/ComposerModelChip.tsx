import { useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { ModelOption } from "../../lib/modelOptions";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";

/**
 * Compact 1-tap harness & model indicator chip shown inside the global home composer.
 * Uses `testID="z0-composer-model-chip"` (never `attached-composer-*`) to keep E2E queries unambiguous.
 */
export const ComposerModelChip = memo(function ComposerModelChip({
  option,
  fallbackLabel,
  onPress,
  disabled,
}: {
  readonly option: ModelOption | null;
  readonly fallbackLabel?: string | null;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const surface = flattenThemeColor(theme["--color-card-alt"], dark ? "#181a17" : "#f4f3ee");
  const chipBg = flattenThemeColor(
    themeColorWithAlpha(theme["--color-primary"], dark ? 0.14 : 0.1),
    surface,
  );
  const chipBorder = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.16 : 0.12);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];

  const harness = option?.providerBadge?.displayName ?? option?.providerLabel ?? null;
  const model = option?.shortName ?? option?.label ?? fallbackLabel ?? gt`Default model`;
  const display = harness ? `${harness} · ${model}` : model;
  const badge = option?.providerBadge;

  return (
    <Pressable
      testID="z0-composer-model-chip"
      accessibilityRole="button"
      accessibilityLabel={gt`Harness and model: ${display}`}
      disabled={disabled}
      onPress={() => {
        z0Haptics.tick();
        onPress();
      }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: chipBg,
          borderColor: chipBorder,
          opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        },
      ]}
    >
      <View style={styles.iconWrap}>
        {badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={option?.providerIconUrl}
            provider={option?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            showBadge
            surfaceColor={chipBg}
            size={15}
          />
        ) : (
          <ProviderIcon
            iconUrl={option?.providerIconUrl}
            provider={option?.providerDriver}
            size={15}
          />
        )}
      </View>
      <Text numberOfLines={1} className="shrink text-xs font-t3-medium" style={{ color: fg }}>
        {display}
      </Text>
      <SymbolView name="chevron.down" size={11} tintColor={muted} type="monochrome" />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    maxWidth: 232,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconWrap: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
});
