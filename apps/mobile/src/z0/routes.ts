import { createNativeStackScreen } from "@react-navigation/native-stack";

import { modalRoute } from "../features/layout/route-options";
import { Z0CallScreen } from "./Z0CallScreen";
import { Z0LIVE_ENABLED } from "./flag";

const screens = {
  Z0Call: createNativeStackScreen({
    screen: Z0CallScreen,
    linking: "z0/call",
    options: modalRoute(),
  }),
};

/**
 * Spread into the root stack. Empty unless the build sets EXPO_PUBLIC_Z0LIVE=1; the cast keeps the
 * navigator's route types stable, since a conditional union would collapse them app-wide.
 */
export const Z0_SCREENS = (Z0LIVE_ENABLED ? screens : {}) as typeof screens;
