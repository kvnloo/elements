import { StackActions, useNavigation } from "@react-navigation/native";
import { T } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "./components/ui/AppText";
import { useAppearancePreferences } from "./features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "./lib/mobileTheme";
import { solidButtonColors, themeInkForeground } from "./lib/themeInk";

/**
 * Themed 404. It used to be a bare title and pill on the screen colour, which the surface matrix
 * (rightly) read as an empty frame in all 10 themes. The card, badge and subtitle give it real
 * structure, and every colour comes from the active theme with a >= 4.5:1 guarantee.
 */
export function NotFoundScreen() {
  const navigation = useNavigation();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const button = solidButtonColors(theme, dark, true);
  const ink = themeInkForeground(theme, dark);
  const border = themeColorWithAlpha(ink.foreground, dark ? 0.16 : 0.12);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 24,
        paddingVertical: 32,
      }}
      style={{ flex: 1, backgroundColor: ink.screen }}
    >
      <View
        testID="z0-not-found-card"
        style={{
          alignSelf: "stretch",
          maxWidth: 480,
          alignItems: "center",
          gap: 14,
          borderRadius: 28,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: ink.card,
          paddingHorizontal: 24,
          paddingVertical: 32,
        }}
      >
        <View
          style={{
            minWidth: 72,
            minHeight: 72,
            borderRadius: 36,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: ink.badge,
            paddingHorizontal: 12,
          }}
        >
          <Text
            className="text-2xl font-t3-bold"
            style={{ color: ink.badgeForeground }}
            allowFontScaling={false}
          >
            404
          </Text>
        </View>
        <Text
          className="text-center text-3xl font-t3-bold"
          style={{ color: ink.foreground }}
          selectable
        >
          <T>Route not found</T>
        </Text>
        <Text className="text-center text-base" style={{ color: ink.mutedForeground }}>
          <T>This link does not lead anywhere in the app. Head back home to keep going.</T>
        </Text>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => ({
            minHeight: 48,
            minWidth: 48,
            borderRadius: 999,
            paddingHorizontal: 24,
            paddingVertical: 14,
            justifyContent: "center",
            backgroundColor: button.background,
            opacity: pressed ? 0.85 : 1,
          })}
          onPress={() => navigation.dispatch(StackActions.replace("Home"))}
        >
          <Text className="text-base font-t3-bold" style={{ color: button.foreground }}>
            <T>Return home</T>
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
