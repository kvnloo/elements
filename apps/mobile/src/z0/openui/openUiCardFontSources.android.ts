// Android only: each require() bundles a font file that Android registers on demand. iOS embeds the
// same files through the expo-font plugin in app.config.ts, so it must not bundle them twice.
export const APP_CARD_FONT_SOURCES: Readonly<Record<string, number>> = {
  "GoogleSans-Regular": require("@expo-google-fonts/google-sans/400Regular/GoogleSans_400Regular.ttf"),
  "GoogleSans-Medium": require("@expo-google-fonts/google-sans/500Medium/GoogleSans_500Medium.ttf"),
  "GoogleSans-Bold": require("@expo-google-fonts/google-sans/700Bold/GoogleSans_700Bold.ttf"),
  "InterTight-Regular": require("@expo-google-fonts/inter-tight/400Regular/InterTight_400Regular.ttf"),
  "InterTight-SemiBold": require("@expo-google-fonts/inter-tight/600SemiBold/InterTight_600SemiBold.ttf"),
  "InterTight-Bold": require("@expo-google-fonts/inter-tight/700Bold/InterTight_700Bold.ttf"),
  "MonaSans-Regular": require("@expo-google-fonts/mona-sans/400Regular/MonaSans_400Regular.ttf"),
  "MonaSans-SemiBold": require("@expo-google-fonts/mona-sans/600SemiBold/MonaSans_600SemiBold.ttf"),
  "MonaSans-Bold": require("@expo-google-fonts/mona-sans/700Bold/MonaSans_700Bold.ttf"),
};
