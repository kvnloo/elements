// Metro-only: each require() is a bundled font asset. Kept apart so tests can mock the table.
// Android only registers these on demand; iOS embeds them through the expo-font plugin.
import type { AppCardFont } from "@t3tools/z0-openui/app-card-themes";

export type AppCardWeight = "regular" | "medium" | "bold";

export const APP_CARD_FONT_ASSETS: Readonly<
  Record<AppCardFont, Readonly<Record<AppCardWeight, { family: string; source: number }>>>
> = {
  "google-sans": {
    regular: {
      family: "GoogleSans-Regular",
      source: require("@expo-google-fonts/google-sans/400Regular/GoogleSans_400Regular.ttf"),
    },
    medium: {
      family: "GoogleSans-Medium",
      source: require("@expo-google-fonts/google-sans/500Medium/GoogleSans_500Medium.ttf"),
    },
    bold: {
      family: "GoogleSans-Bold",
      source: require("@expo-google-fonts/google-sans/700Bold/GoogleSans_700Bold.ttf"),
    },
  },
  "inter-tight": {
    regular: {
      family: "InterTight-Regular",
      source: require("@expo-google-fonts/inter-tight/400Regular/InterTight_400Regular.ttf"),
    },
    medium: {
      family: "InterTight-SemiBold",
      source: require("@expo-google-fonts/inter-tight/600SemiBold/InterTight_600SemiBold.ttf"),
    },
    bold: {
      family: "InterTight-Bold",
      source: require("@expo-google-fonts/inter-tight/700Bold/InterTight_700Bold.ttf"),
    },
  },
  "mona-sans": {
    regular: {
      family: "MonaSans-Regular",
      source: require("@expo-google-fonts/mona-sans/400Regular/MonaSans_400Regular.ttf"),
    },
    medium: {
      family: "MonaSans-SemiBold",
      source: require("@expo-google-fonts/mona-sans/600SemiBold/MonaSans_600SemiBold.ttf"),
    },
    bold: {
      family: "MonaSans-Bold",
      source: require("@expo-google-fonts/mona-sans/700Bold/MonaSans_700Bold.ttf"),
    },
  },
};
