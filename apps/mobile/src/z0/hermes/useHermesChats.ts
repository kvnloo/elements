/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { EnvironmentId, HermesChatConversation } from "@t3tools/contracts";
import { useMemo } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

export {
  filterHermesConversations,
  formatHermesConversationTitle,
  formatHermesRelativeAge,
} from "./hermesChatHelpers";

export interface ScopedHermesConversation extends HermesChatConversation {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}

/**
 * Reads multi-profile Hermes conversations from the active environment's T3 server.
 * Gracefully returns an empty list against older T3 servers (such as stock 0.1.11) that do not
 * yet expose `hermes.chatList`.
 */
export function useHermesChats(
  environmentId: EnvironmentId | null,
  environmentLabel = "Studio",
) {
  const query = useEnvironmentQuery(
    environmentId === null
      ? null
      : serverEnvironment.hermesChatList({
          environmentId,
          input: { limit: 100, sinceDays: 30, includeKanban: false },
        }),
  );
  const data = query.data;
  const conversations = useMemo<ScopedHermesConversation[]>(() => {
    if (!environmentId || !data || data.availability !== "ready") return [];
    return data.conversations.map((conv) => ({
      ...conv,
      environmentId,
      environmentLabel,
    }));
  }, [data, environmentId, environmentLabel]);

  const profiles = useMemo<readonly string[]>(() => {
    if (!data || data.availability !== "ready") return [];
    if (data.profiles.length > 0) return data.profiles;
    return [...new Set(data.conversations.map((c) => c.profile))].sort();
  }, [data]);

  return {
    conversations,
    profiles,
    availability: data?.availability ?? null,
    isPending: query.isPending && data === null,
    refresh: query.refresh,
  };
}

export function useHermesChatTranscript(
  environmentId: EnvironmentId | null,
  sessionKey: string | null,
) {
  const query = useEnvironmentQuery(
    environmentId === null || !sessionKey
      ? null
      : serverEnvironment.hermesChatTranscript({
          environmentId,
          input: { sessionKey, limit: 250 },
        }),
  );
  return {
    transcript: query.data,
    isPending: query.isPending && query.data === null,
    error: query.error,
    refresh: query.refresh,
  };
}
