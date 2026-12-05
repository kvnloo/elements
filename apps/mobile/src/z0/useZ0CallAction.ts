/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useNavigation } from "@react-navigation/native";

import type { AppBarAction } from "../components/ui/AppBar.types";
import type { Z0CallThreadContext } from "./call-context";
import { Z0LIVE_ENABLED } from "./flag";

/** The thread header's "Call" button, or null when the integration is off. */
export function useZ0CallAction(callContext?: Z0CallThreadContext): AppBarAction | null {
  const navigation = useNavigation();
  if (!Z0LIVE_ENABLED) return null;
  return {
    accessibilityLabel: "Call z0live",
    icon: "mic",
    separateBackground: false,
    onPress: () => navigation.navigate("Z0Call", callContext ? { callContext } : undefined),
  };
}
