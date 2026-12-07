import { createNativeStackScreen } from "@react-navigation/native-stack";
import { AppRegistry } from "react-native";

import { modalRoute } from "../features/layout/route-options";
import { Z0CardGalleryScreen } from "./cards/Z0CardGalleryScreen";
import { Z0CallScreen } from "./Z0CallScreen";
import { Z0HermesScreen } from "./Z0HermesScreen";
import { Z0HermesChatScreen } from "./hermes/Z0HermesChatScreen";
import { Z0RippleScreen } from "./ripple/Z0RippleScreen";
import { Z0LIVE_ENABLED } from "./flag";
import { Z0PhantomatDemoScreen } from "./phantomat/Z0PhantomatDemoScreen";
import { Z0MiniApp } from "./appwidgets/Z0MiniApp";
import { Z0SurfacesScreen } from "./appwidgets/Z0SurfacesScreen";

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
} as typeof screens & typeof hermesScreens;
