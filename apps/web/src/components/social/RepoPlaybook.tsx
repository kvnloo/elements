import type { EnvironmentId } from "@t3tools/contracts";
import { playbookContent } from "@t3tools/client-runtime/state/social-logic";

import { useClientSettings, useClientSettingsHydrated } from "~/hooks/useSettings";
import { useEnvironmentQuery } from "~/state/query";
import { socialEnvironment } from "~/state/social";

export function RepoPlaybook({
  environmentId,
  repo,
}: {
  environmentId: EnvironmentId;
  repo: string;
}) {
  const hydrated = useClientSettingsHydrated();
  const enabled = useClientSettings((settings) => settings.showWavelengthPlaybooks);
  const { data, error } = useEnvironmentQuery(
    hydrated && enabled ? socialEnvironment.playbook({ environmentId, input: { repo } }) : null,
  );
  if (!data || error) return null;
  const { summary, lines } = playbookContent(data);
  return (
    <details
      key={repo}
      className="mx-4 mb-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs wrap-anywhere"
    >
      <summary className="cursor-pointer font-medium">
        Repo playbook
        <span className="ml-2 font-normal text-muted-foreground">{summary}</span>
      </summary>
      <ul className="mt-2 max-h-48 list-disc space-y-1.5 overflow-y-auto pl-4">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  );
}
