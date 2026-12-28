import type {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ThreadIntelLens,
  ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

export interface TopicInsightsLaunchRequest {
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly lens?: ThreadIntelLens | undefined;
  readonly includeThreadIds?: ReadonlyArray<ThreadId> | undefined;
  readonly requestNonce: number;
}

interface ThreadIntelDialogStoreState {
  readonly open: boolean;
  readonly request: TopicInsightsLaunchRequest | null;
}

let state: ThreadIntelDialogStoreState = { open: false, request: null };
let nonceCounter = 0;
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

function getSnapshot(): ThreadIntelDialogStoreState {
  return state;
}

export function useTopicInsightsDialogState(): ThreadIntelDialogStoreState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function openTopicInsightsDialog(input: {
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly lens?: ThreadIntelLens | undefined;
  readonly includeThreadIds?: ReadonlyArray<ThreadId> | undefined;
}): void {
  nonceCounter += 1;
  state = {
    open: true,
    request: {
      topic: input.topic.trim(),
      environmentId: input.environmentId,
      projectIds: input.projectIds,
      lens: input.lens,
      includeThreadIds: input.includeThreadIds,
      requestNonce: nonceCounter,
    },
  };
  emit();
}

export function closeTopicInsightsDialog(): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

/**
 * Rebuilds a clean consolidation brief dynamically from ONLY the user's currently selected
 * context threads (so toggling threads on/off immediately shapes what launches into a new thread).
 */
export function buildFilteredMasterBrief(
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
      `- **${t.title}** (\`${t.threadId}\`, ${t.workState}, recommended: ${t.recommendedAction}): ${t.oneLineTakeaway}`,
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
        `- **${d.id}: ${d.title}** (leverage ${d.leverageScore}/10, ${d.effort} effort, ${d.state}): ${d.summary}`,
      );
    }
  }
  lines.push(
    "",
    "Use the selected threads above as canonical context, resolve any conflicts, and execute the top P0 next step.",
  );
  return lines.join("\n");
}

export function shouldAutoStartTopicInsights(input: {
  readonly open: boolean;
  readonly topic: string;
  readonly environmentId: EnvironmentId | null;
  readonly canRunInsights: boolean;
}): boolean {
  return (
    input.open &&
    input.topic.trim().length >= 2 &&
    input.environmentId !== null &&
    input.canRunInsights
  );
}

export function computeRecommendedPinIds(input: {
  readonly result: ThreadIntelTopicInsightsResult | null;
  readonly selectedThreadIds: ReadonlySet<string>;
  readonly pinnedFeedbackIds: ReadonlySet<string>;
}): ThreadId[] {
  const { result, selectedThreadIds, pinnedFeedbackIds } = input;
  if (!result) return [];
  const threadById = new Map(result.threads.map((t) => [t.threadId, t] as const));
  const ids = new Set<ThreadId>();
  for (const t of result.threads) {
    if (
      selectedThreadIds.has(t.threadId) &&
      t.recommendedAction === "pin_now" &&
      !t.pinned &&
      !pinnedFeedbackIds.has(t.threadId)
    ) {
      ids.add(t.threadId);
    }
  }
  for (const p of result.priorities) {
    if (p.tier === "P0") {
      for (const id of p.threadIds) {
        const thread = threadById.get(id);
        if (thread && selectedThreadIds.has(id) && !thread.pinned && !pinnedFeedbackIds.has(id)) {
          ids.add(id);
        }
      }
    }
  }
  return [...ids];
}

export function computeRecommendedSettleIds(input: {
  readonly result: ThreadIntelTopicInsightsResult | null;
  readonly selectedThreadIds: ReadonlySet<string>;
  readonly settledFeedbackIds: ReadonlySet<string>;
}): ThreadId[] {
  const { result, selectedThreadIds, settledFeedbackIds } = input;
  if (!result) return [];
  const threadById = new Map(result.threads.map((t) => [t.threadId, t] as const));
  const ids = new Set<ThreadId>();
  for (const t of result.threads) {
    if (
      selectedThreadIds.has(t.threadId) &&
      t.recommendedAction === "settle" &&
      t.status !== "settled" &&
      t.status !== "archived" &&
      !settledFeedbackIds.has(t.threadId)
    ) {
      ids.add(t.threadId);
    }
  }
  for (const c of result.consolidations) {
    for (const id of c.settleThreadIds) {
      const thread = threadById.get(id);
      if (
        thread &&
        selectedThreadIds.has(id) &&
        thread.status !== "settled" &&
        thread.status !== "archived" &&
        !settledFeedbackIds.has(id)
      ) {
        ids.add(id);
      }
    }
  }
  return [...ids];
}

export function resolveThreadIntelScopeTarget(input: {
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
