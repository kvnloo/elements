import type {
  EnvironmentId,
  SparkItem,
  SparkPassportSummary,
  SparkSource,
  SparksAvailability,
} from "@t3tools/contracts";
import { useMemo, useState } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export {
  availableSparkSources,
  buildSparkCreationPrompt,
  buildSparkVoiceContext,
  defaultSparkPrompts,
  filterSparksBySource,
  formatSparkMediaBadge,
  formatSparkRelativeAge,
  formatSparkSourceLabel,
  isSafeSparkUrl,
  resolveSparkPrompts,
  SPARK_GOLD_DARK,
  SPARK_GOLD_LIGHT,
  SPARK_SOURCE_LABELS,
  sparkSourceBrand,
} from "./sparksHelpers";

export interface RecentSparksState {
  readonly sparks: ReadonlyArray<SparkItem>;
  readonly connectedSources: ReadonlyArray<SparkSource>;
  readonly passportSummary: SparkPassportSummary | null;
  readonly companionEndpointHint: string | null;
  readonly availability: SparksAvailability | null;
  readonly isEmpty: boolean;
  readonly isPending: boolean;
  readonly refresh: () => void;
  readonly excludeSpark: (sparkId: string) => void;
}

/**
 * Reads local recent Sparks from the active environment's T3 server.
 * Gracefully degrades to empty on older servers (such as 0.1.11) without `sparks.list`.
 */
export function useRecentSparks(
  environmentId: EnvironmentId | null,
  limit = 24,
): RecentSparksState {
  const [hiddenIds, setHiddenIds] = useState<ReadonlyArray<string>>([]);
  const query = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.sparksList({
          environmentId,
          input: { limit },
        }),
  );
  const runExclude = useAtomCommand(serverEnvironment.sparksExclude, { reportFailure: false });
  const data = query.data;

  const sparks = useMemo<ReadonlyArray<SparkItem>>(() => {
    if (!environmentId || !data || data.availability !== "ready") return [];
    if (hiddenIds.length === 0) return data.sparks;
    const hidden = new Set(hiddenIds);
    return data.sparks.filter((spark) => !hidden.has(spark.id));
  }, [data, environmentId, hiddenIds]);

  const excludeSpark = (sparkId: string) => {
    setHiddenIds((prev) => (prev.includes(sparkId) ? prev : [...prev, sparkId]));
    if (!environmentId) return;
    void runExclude({
      environmentId,
      input: { sparkId, excluded: true },
    });
  };

  return {
    sparks,
    connectedSources: data?.connectedSources ?? [],
    passportSummary: data?.passportSummary ?? null,
    companionEndpointHint: data?.companionEndpointHint ?? null,
    availability: data?.availability ?? null,
    isEmpty: sparks.length === 0,
    isPending: query.isPending && data === null && query.failure === null,
    refresh: query.refresh,
    excludeSpark,
  };
}
