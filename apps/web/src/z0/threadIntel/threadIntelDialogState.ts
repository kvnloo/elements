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
