import { useAtomValue } from "@effect/atom-react";
import { playbookContent } from "@t3tools/client-runtime/state/social-logic";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { mobilePreferencesAtom } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { socialEnvironment } from "../../state/social";

export function RepoPlaybook({
  environmentId,
  repo,
}: {
  environmentId: EnvironmentId;
  repo: string;
}) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const enabled =
    AsyncResult.isSuccess(preferences) && preferences.value.showWavelengthPlaybooks !== false;
  const { data, error } = useEnvironmentQuery(
    enabled ? socialEnvironment.playbook({ environmentId, input: { repo } }) : null,
  );
  const [expanded, setExpanded] = useState(false);
  if (!data || error) return null;
  const { summary, lines } = playbookContent(data);
  return (
    <View className="rounded-xl border border-border bg-subtle px-3">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="min-h-12 flex-row items-center justify-between gap-2 py-2"
      >
        <View className="flex-1">
          <Text className="text-sm font-t3-medium text-foreground">Repo playbook</Text>
          {summary ? <Text className="text-xs text-foreground-muted">{summary}</Text> : null}
        </View>
        <Text className="text-sm text-primary">{expanded ? "Hide" : "Show"}</Text>
      </Pressable>
      {expanded ? (
        <View className="gap-2 pb-3">
          {lines.map((line) => (
            <Text className="text-sm text-foreground" key={line}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}
