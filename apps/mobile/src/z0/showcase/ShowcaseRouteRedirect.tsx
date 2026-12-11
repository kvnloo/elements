/* oxlint-disable t3code/no-untranslated-copy -- dev/E2E-only surface gated by EXPO_PUBLIC_SHOWCASE; English-only. */
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useEffect } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SHOWCASE_THREAD_ID } from "../../features/showcase/showcaseCaptureModel";
import { environmentThreadShells } from "../../state/threads";
import { showcaseRouteParams } from "./showcaseReach";

/**
 * `showcase/surface?id=route:<Name>` replaces itself with the real route and its fixture params,
 * so a capture reaches routes that only `navigate()` can open. Unknown names render a visible miss.
 */
export function ShowcaseRouteRedirect(props: { readonly name: string }) {
  const { name } = props;
  const navigation = useNavigation();
  // Subscribe: fixture shells arrive after pairing, so a one-shot read would stay "not ready" forever.
  const shells = useAtomValue(environmentThreadShells.threadShellsAtom);
  const thread = shells.find((shell) => String(shell.id) === SHOWCASE_THREAD_ID);
  const environmentId = thread ? String(thread.environmentId) : null;
  const params =
    environmentId === null
      ? null
      : showcaseRouteParams(name, { environmentId, threadId: SHOWCASE_THREAD_ID });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-shot redirect into the requested real route
  useEffect(() => {
    if (params) navigation.dispatch(StackActions.replace(name, params));
  }, [name, navigation, params]);

  return (
    <View testID="showcase-route" className="items-center justify-center p-6">
      <Text className="text-foreground-muted">
        {params
          ? `Opening ${name}`
          : environmentId === null
            ? "Showcase fixture not ready"
            : `Unknown showcase route: ${name}`}
      </Text>
    </View>
  );
}
