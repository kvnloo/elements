import { createNativeStackScreen } from "@react-navigation/native-stack";
import { AppRegistry } from "react-native";

import { lazyScreen } from "../lib/lazyScreen";
import { modalRoute } from "../features/layout/route-options";
import { Z0LIVE_ENABLED } from "./flag";
import { SHOWCASE_SCREENS } from "./showcase/routes";

// Every screen module loads on first navigation (or first mini-app launch), so the card gallery,
// call, Hermes and surface trees do not run before Home's first paint.
const Z0CardGalleryScreen = lazyScreen(
  () =>
    (require("./cards/Z0CardGalleryScreen") as typeof import("./cards/Z0CardGalleryScreen"))
      .Z0CardGalleryScreen,
);
const Z0CallScreen = lazyScreen(
  () => (require("./Z0CallScreen") as typeof import("./Z0CallScreen")).Z0CallScreen,
);
const Z0HermesScreen = lazyScreen(
  () => (require("./Z0HermesScreen") as typeof import("./Z0HermesScreen")).Z0HermesScreen,
);
const Z0HermesChatScreen = lazyScreen(
  () =>
    (require("./hermes/Z0HermesChatScreen") as typeof import("./hermes/Z0HermesChatScreen"))
      .Z0HermesChatScreen,
);
const Z0RippleScreen = lazyScreen(
  () =>
    (require("./ripple/Z0RippleScreen") as typeof import("./ripple/Z0RippleScreen")).Z0RippleScreen,
);
const Z0PhantomatDemoScreen = lazyScreen(
  () =>
    (
      require("./phantomat/Z0PhantomatDemoScreen") as typeof import("./phantomat/Z0PhantomatDemoScreen")
    ).Z0PhantomatDemoScreen,
);
const Z0SurfacesScreen = lazyScreen(
  () =>
    (require("./appwidgets/Z0SurfacesScreen") as typeof import("./appwidgets/Z0SurfacesScreen"))
      .Z0SurfacesScreen,
);
const Z0MiniApp = lazyScreen(
  () => (require("./appwidgets/Z0MiniApp") as typeof import("./appwidgets/Z0MiniApp")).Z0MiniApp,
);

// Root component of Z0MiniAppActivity (bubble / adjacent / freeform window), on the same runtime.
if (Z0LIVE_ENABLED) AppRegistry.registerComponent("Z0MiniApp", () => Z0MiniApp);

/** Hermes board, routines, bots and resume lock. Needs no voice stack, so it is not flag-gated. */
const hermesScreens = {
  Z0Hermes: createNativeStackScreen({
    screen: Z0HermesScreen,
    linking: "z0/hermes",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { title: "Hermes" },
  }),
  Z0HermesChat: createNativeStackScreen({
    screen: Z0HermesChatScreen,
    linking: "z0/hermes-chat",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { headerShown: false, title: "Hermes chat" },
  }),
  Z0Ripple: createNativeStackScreen({
    screen: Z0RippleScreen,
    linking: "z0/ripple",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { title: "Ripple" },
  }),
};

const screens = {
  Z0Call: createNativeStackScreen({
    screen: Z0CallScreen,
    linking: "z0/call",
    options: modalRoute(),
  }),
  Z0CardGallery: createNativeStackScreen({
    screen: Z0CardGalleryScreen,
    linking: "z0/cards",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { title: "Cards" },
  }),
  Z0Surfaces: createNativeStackScreen({
    screen: Z0SurfacesScreen,
    linking: "z0/surfaces",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { title: "Surfaces" },
  }),
  Z0PhantomatDemo: createNativeStackScreen({
    screen: Z0PhantomatDemoScreen,
    linking: "z0/phantomat-demo",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- fork-owned screen; English-only.
    options: { title: "Phantomat demo" },
  }),
};

/**
 * Spread into the root stack. Empty unless the build sets EXPO_PUBLIC_Z0LIVE=1; the cast keeps the
 * navigator's route types stable, since a conditional union would collapse them app-wide.
 */
export const Z0_SCREENS = {
  ...hermesScreens,
  ...(Z0LIVE_ENABLED ? screens : {}),
  ...SHOWCASE_SCREENS,
} as typeof screens & typeof hermesScreens & typeof SHOWCASE_SCREENS;
