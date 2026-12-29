/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { Icon } from "@expo/ui/jetpack-compose";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { NativeThemeHost } from "../components/ui/NativeThemeHost.android";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";

export const HOME_VOICE_BUTTON_SIZE = 48;
export const HOME_VOICE_BUTTON_GAP = 12;

function openZ0Call(): void {
  void import("../lib/rootNavigation").then(({ rootNavigationRef }) => {
    if (rootNavigationRef.isReady()) rootNavigationRef.navigate("Z0Call");
  });
}

/** Bottom-reachable thumb-zone trigger for Live Voice (`z0live`) on Home. */
export function Z0HomeVoiceButton(props: { readonly style?: StyleProp<ViewStyle> }) {
  const { themeVariables } = useAppearancePreferences();

  return (
    <Pressable
      testID="z0-home-voice-fab"
      accessibilityRole="button"
      accessibilityLabel="Start live voice call"
      android_ripple={{ foreground: true, borderless: false }}
      onPress={openZ0Call}
      style={[
        {
          position: "absolute",
          width: HOME_VOICE_BUTTON_SIZE,
          height: HOME_VOICE_BUTTON_SIZE,
          borderRadius: HOME_VOICE_BUTTON_SIZE / 2,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: themeVariables["--color-border"] ?? "#27272a",
          backgroundColor: themeVariables["--color-card"] ?? "#18181b",
          elevation: 4,
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.2,
          shadowRadius: 4,
        },
        props.style,
      ]}
    >
      <NativeThemeHost matchContents={{ vertical: true }} ignoreSafeAreaKeyboardInsets>
        <Icon
          source={require("../../assets/icons/mic.xml")}
          size={20}
          tint={themeVariables["--color-foreground"] ?? "#ffffff"}
        />
      </NativeThemeHost>
    </Pressable>
  );
}
