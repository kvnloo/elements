import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { dismissReceipt, useSwipeReceipt } from "./swipeReceipt";

/** The 5s undo / re-time receipt, themed from active Uniwind tokens and docked above the composer. */
export function SwipeReceiptBar() {
  const gt = useGT();
  const receipt = useSwipeReceipt();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  if (receipt === null) return null;

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const barSurface = flattenThemeColor(theme["--color-card-alt"], screenBg);
  const barBg = themeColorWithAlpha(theme["--color-card-alt"], dark ? 0.94 : 0.97);
  const barBorder = theme["--color-composer-border"] || theme["--color-border"];
  const chipBg = theme["--color-secondary"];
  const undoColor = themeColorWithContrast(theme["--color-primary-text"], barSurface, 4.5);

  const run = (action: () => void) => {
    dismissReceipt();
    action();
  };

  return (
    <Animated.View
      key={receipt.id}
      entering={FadeInDown.duration(120)}
      exiting={FadeOut.duration(120)}
      testID="z0-swipe-receipt"
      accessibilityLiveRegion="polite"
      style={{
        alignItems: "center",
        backgroundColor: barBg,
        borderColor: barBorder,
        borderRadius: 20,
        borderWidth: 1,
        flexDirection: "row",
        gap: 8,
        marginBottom: 8,
        marginHorizontal: 12,
        minHeight: 50,
        paddingHorizontal: 14,
        paddingVertical: 2,
      }}
    >
      <Text className="text-sm font-t3-medium text-foreground">{receipt.text}</Text>
      <View
        style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}
      >
        {receipt.retimes.map((choice) => (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            onPress={() => run(choice.apply)}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              opacity: pressed ? 0.68 : 1,
            })}
          >
            <View
              style={{
                backgroundColor: chipBg,
                borderRadius: 12,
                paddingHorizontal: 9,
                paddingVertical: 5,
              }}
            >
              <Text className="text-xs font-t3-medium text-foreground-muted">{choice.label}</Text>
            </View>
          </Pressable>
        ))}
      </View>
      {receipt.undo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Undo`}
          onPress={() => {
            const { undo } = receipt;
            if (undo) run(undo);
          }}
          style={({ pressed }) => ({
            minHeight: 44,
            minWidth: 48,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 8,
            opacity: pressed ? 0.68 : 1,
          })}
        >
          <Text className="text-sm font-t3-bold" style={{ color: undoColor }}>
            {gt`Undo`}
          </Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}
