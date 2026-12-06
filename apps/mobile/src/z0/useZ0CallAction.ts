/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useNavigation, useRoute } from "@react-navigation/native";

import type { AppBarAction } from "../components/ui/AppBar.types";
import type { Z0CallThreadContext } from "./call-context";
import { Z0LIVE_ENABLED } from "./flag";
import { readThreadTargetParams } from "./thread-target";

/** The thread header's "Call" button, or null when the integration is off. */
export function useZ0CallAction(callContext?: Z0CallThreadContext): AppBarAction | null {
  const navigation = useNavigation();
  const route = useRoute();
  if (!Z0LIVE_ENABLED) return null;
  const isDraft = callContext?.screen === "draft-thread";
  const target = isDraft ? undefined : readThreadTargetParams(route.params);
  const params =
    target || callContext
      ? {
          ...target,
          ...(isDraft ? { draft: true } : undefined),
          ...(callContext ? { callContext } : undefined),
        }
      : undefined;
  return {
    accessibilityLabel: "Call z0live",
    icon: "mic",
    separateBackground: false,
    onPress: () => navigation.navigate("Z0Call", params),
  };
}
