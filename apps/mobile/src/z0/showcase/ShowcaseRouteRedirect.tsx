/* oxlint-disable t3code/no-untranslated-copy -- dev/E2E-only surface gated by EXPO_PUBLIC_SHOWCASE; English-only. */
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useEffect } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SHOWCASE_THREAD_ID } from "../../features/showcase/showcaseCaptureModel";
import { environmentThreadShells } from "../../state/threads";
import { SHOWCASE_DRAFT_ROUTES, showcaseDraftSeed, showcaseRouteParams } from "./showcaseReach";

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

  const projectId = thread ? String(thread.projectId) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-shot redirect into the requested real route
  useEffect(() => {
    if (!params) return;
    if (!SHOWCASE_DRAFT_ROUTES.includes(name) || environmentId === null || projectId === null) {
      navigation.dispatch(StackActions.replace(name, params));
      return;
    }
    // Draft-flow routes read the new-task flow a draft Thread owns; seed one with the fixture
    // project, then open the route above it so it renders its real sheet, not "Choose project".
    const seed = showcaseDraftSeed({ environmentId, threadId: SHOWCASE_THREAD_ID, projectId });
    navigation.dispatch(StackActions.replace("Thread", seed));
    navigation.dispatch(StackActions.push(name, params));
  }, [environmentId, name, navigation, params, projectId]);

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
