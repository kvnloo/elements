import type {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ThreadIntelLens,
  ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

export interface MobileTopicInsightsRequest {
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly lens?: ThreadIntelLens | undefined;
  readonly includeThreadIds?: ReadonlyArray<ThreadId> | undefined;
  readonly requestNonce: number;
}

export interface MobileThreadIntelStoreState {
  readonly askAiNonce: number;
  readonly askAiQuery: string;
  readonly topicSheetOpen: boolean;
  readonly topicRequest: MobileTopicInsightsRequest | null;
}

let state: MobileThreadIntelStoreState = {
  askAiNonce: 0,
  askAiQuery: "",
  topicSheetOpen: false,
  topicRequest: null,
};

let topicNonce = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): MobileThreadIntelStoreState {
  return state;
}

export function useMobileThreadIntelStore(): MobileThreadIntelStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Triggers Ask AI Thread Finder inside HomeScreen for `query`. */
export function triggerMobileAskAiSearch(query: string): void {
  const trimmed = query.trim();
  if (trimmed.length < 2) return;
  state = {
    ...state,
    askAiNonce: state.askAiNonce + 1,
    askAiQuery: trimmed,
  };
  emit();
}

/** Opens the opaque Plane C Topic PM & Diamonds Studio sheet on Mobile. */
export function openMobileTopicInsights(input: {
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly lens?: ThreadIntelLens | undefined;
  readonly includeThreadIds?: ReadonlyArray<ThreadId> | undefined;
}): void {
  topicNonce += 1;
  state = {
    ...state,
    topicSheetOpen: true,
    topicRequest: {
      topic: input.topic.trim(),
      environmentId: input.environmentId,
      projectIds: input.projectIds,
      lens: input.lens,
      includeThreadIds: input.includeThreadIds,
      requestNonce: topicNonce,
    },
  };
  emit();
}

export function closeMobileTopicInsights(): void {
  if (!state.topicSheetOpen) return;
  state = { ...state, topicSheetOpen: false };
  emit();
}

export function buildMobileFilteredBrief(
  result: ThreadIntelTopicInsightsResult,
  selectedIds: ReadonlySet<string>,
): string {
  const chosenThreads = result.threads.filter((t) => selectedIds.has(t.threadId));
  if (
    chosenThreads.length === result.threads.length &&
    result.masterBriefPrompt.trim().length > 0
  ) {
    return result.masterBriefPrompt;
  }
  const lines: string[] = [
    `# Consolidated Context Brief: ${result.topic}`,
    "",
    result.executiveSummary,
    "",
    `## Selected Threads (${chosenThreads.length} of ${result.threads.length})`,
  ];
  for (const t of chosenThreads) {
    lines.push(
      `- **${t.title}** (\`${t.threadId}\`, ${t.workState}, action: ${t.recommendedAction}): ${t.oneLineTakeaway}`,
    );
  }
  const relevantPriorities = result.priorities.filter(
    (p) => p.threadIds.length === 0 || p.threadIds.some((id) => selectedIds.has(id)),
  );
  if (relevantPriorities.length > 0) {
    lines.push("", "## Reprioritized Plan");
    for (const p of relevantPriorities) {
      lines.push(`${p.rank}. **[${p.tier}] ${p.title}**: ${p.nextStep} _(${p.whyNow})_`);
    }
  }
  const relevantDiamonds = result.diamonds.filter(
    (d) => d.sourceThreadIds.length === 0 || d.sourceThreadIds.some((id) => selectedIds.has(id)),
  );
  if (relevantDiamonds.length > 0) {
    lines.push("", "## Diamonds in the Rough");
    for (const d of relevantDiamonds) {
      lines.push(
        `- **${d.id}: ${d.title}** (leverage ${d.leverageScore}/10, ${d.effort} effort): ${d.summary}`,
      );
    }
  }
  lines.push(
    "",
    "Use the selected threads above as canonical context, reconcile any conflicts, and execute the top P0 next step.",
  );
  return lines.join("\n");
}

export function shouldAutoStartMobileTopicInsights(input: {
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly canRunInsights: boolean;
}): boolean {
  return input.topic.trim().length >= 2 && input.environmentId !== null && input.canRunInsights;
}

export function resolveMobileThreadIntelScopeTarget(input: {
  readonly preferredEnvironmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly scopedProjectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }>;
}): {
  readonly environmentId: EnvironmentId | null;
  readonly projectIds: ReadonlyArray<ProjectId> | undefined;
} {
  const connectedSet = new Set(input.connectedEnvironmentIds);
  const fallbackEnvironmentId =
    (input.preferredEnvironmentId &&
    (connectedSet.size === 0 || connectedSet.has(input.preferredEnvironmentId))
      ? input.preferredEnvironmentId
      : null) ??
    input.connectedEnvironmentIds[0] ??
    input.preferredEnvironmentId ??
    null;

  if (input.scopedProjectRefs.length === 0) {
    return { environmentId: fallbackEnvironmentId, projectIds: undefined };
  }

  const preferredMatches =
    fallbackEnvironmentId !== null
      ? input.scopedProjectRefs.filter((ref) => ref.environmentId === fallbackEnvironmentId)
      : [];
  if (preferredMatches.length > 0) {
    return {
      environmentId: fallbackEnvironmentId,
      projectIds: [...new Set(preferredMatches.map((ref) => ref.projectId))],
    };
  }

  const connectedScopedRef =
    connectedSet.size > 0
      ? input.scopedProjectRefs.find((ref) => connectedSet.has(ref.environmentId))
      : undefined;
  const chosenEnvironmentId =
    connectedScopedRef?.environmentId ?? input.scopedProjectRefs[0]!.environmentId;
  const matchedProjectIds = [
    ...new Set(
      input.scopedProjectRefs
        .filter((ref) => ref.environmentId === chosenEnvironmentId)
        .map((ref) => ref.projectId),
    ),
  ];
  return {
    environmentId: chosenEnvironmentId,
    projectIds: matchedProjectIds.length > 0 ? matchedProjectIds : undefined,
  };
}
