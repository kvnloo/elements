import { useGT } from "gt-react-native";
import { Pressable, View, useWindowDimensions } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { RECEIPT_TOUCH, receiptLayout } from "./receiptLayout";
import { dismissReceipt, useSwipeReceipt } from "./swipeReceipt";

/** The undo / re-time receipt, themed from active Uniwind tokens and docked above the composer. */
export function SwipeReceiptBar() {
  const gt = useGT();
  const receipt = useSwipeReceipt();
  const { fontScale } = useWindowDimensions();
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

  const stacked = receiptLayout(fontScale, receipt.retimes.length) === "stacked";
  const inlineRetimes = receipt.retimes.length > 0 && !stacked;

  const retimes =
    receipt.retimes.length > 0 ? (
      <View
        testID="z0-swipe-receipt-retimes"
        style={
          stacked
            ? { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }
            : { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }
        }
      >
        {receipt.retimes.map((choice) => (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityLabel={choice.label}
            onPress={() => run(choice.apply)}
            style={({ pressed }) => ({
              maxWidth: "100%",
              minHeight: RECEIPT_TOUCH,
              minWidth: RECEIPT_TOUCH,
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
    ) : null;

  return (
    <Animated.View
      key={receipt.id}
      entering={FadeInDown.duration(120)}
      exiting={FadeOut.duration(120)}
      testID="z0-swipe-receipt"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: barBg,
        borderColor: barBorder,
        borderRadius: 20,
        borderWidth: 1,
        marginBottom: 8,
        marginHorizontal: 12,
        minHeight: 50,
        paddingHorizontal: 14,
        paddingVertical: 2,
      }}
    >
      <View
        testID="z0-swipe-receipt-header"
        style={{ alignItems: "center", flexDirection: "row", gap: 8, minHeight: 46 }}
      >
        <Text
          className="text-sm font-t3-medium text-foreground"
          style={{ flexGrow: inlineRetimes ? 0 : 1, flexShrink: 1 }}
        >
          {receipt.text}
        </Text>
        {inlineRetimes ? retimes : null}
        {receipt.undo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Undo`}
            onPress={() => {
              const { undo } = receipt;
              if (undo) run(undo);
            }}
            style={({ pressed }) => ({
              minHeight: RECEIPT_TOUCH,
              minWidth: RECEIPT_TOUCH,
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
      </View>
      {stacked ? <View style={{ paddingBottom: 6 }}>{retimes}</View> : null}
    </Animated.View>
  );
}
