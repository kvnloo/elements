import { createNativeStackScreen } from "@react-navigation/native-stack";

import { lazyScreen } from "../../lib/lazyScreen";
import { SHOWCASE_ENABLED } from "./flag";

const ShowcaseSurfaceScreen = lazyScreen(
  () =>
    (require("./ShowcaseSurfaceScreen") as typeof import("./ShowcaseSurfaceScreen"))
      .ShowcaseSurfaceScreen,
);

const showcaseScreens = {
  ShowcaseSurface: createNativeStackScreen({
    screen: ShowcaseSurfaceScreen,
    linking: "showcase/surface",
    // oxlint-disable-next-line t3code/no-untranslated-copy -- dev-only route, header is hidden
    options: { title: "Showcase", headerShown: false },
  }),
};

/** Spread into the root stack. Empty unless the build sets EXPO_PUBLIC_SHOWCASE=1. */
export const SHOWCASE_SCREENS = (SHOWCASE_ENABLED ? showcaseScreens : {}) as typeof showcaseScreens;
