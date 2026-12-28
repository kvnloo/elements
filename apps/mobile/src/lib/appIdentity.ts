import Constants from "expo-constants";

/** Elements is an unofficial fork, so it may not carry the T3 name or logo (TRADEMARK.md). */
export const IS_ELEMENTS_APP = Constants.expoConfig?.extra?.appVariant === "elements";

export const APP_NAME = IS_ELEMENTS_APP ? "Elements" : "T3 Code";
