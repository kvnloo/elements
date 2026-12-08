import type { AppCardFont } from "@t3tools/z0-openui/app-card-themes";

export type AppCardWeight = "regular" | "medium" | "bold";

// Family names match the files embedded on iOS (app.config.ts appCardFonts); Android needs one
// family per weight.
export const APP_CARD_FAMILIES: Readonly<
  Record<AppCardFont, Readonly<Record<AppCardWeight, string>>>
> = {
  "google-sans": {
    regular: "GoogleSans-Regular",
    medium: "GoogleSans-Medium",
    bold: "GoogleSans-Bold",
  },
  "inter-tight": {
    regular: "InterTight-Regular",
    medium: "InterTight-SemiBold",
    bold: "InterTight-Bold",
  },
  "mona-sans": {
    regular: "MonaSans-Regular",
    medium: "MonaSans-SemiBold",
    bold: "MonaSans-Bold",
  },
};
