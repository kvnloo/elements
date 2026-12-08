import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { ONBOARDING_PROMPT_OPENING } from "./onboardingPrompt";

interface DraftLike {
  readonly text: string;
  readonly project?: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly createdAt?: string;
  };
}

/**
 * The newest unsent onboarding draft for this project, so repeated launches reopen it instead of
 * stacking a new copy. Newest wins by `project.createdAt`.
 */
export function findOnboardingDraftKey(
  drafts: Readonly<Record<string, DraftLike>>,
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
): string | null {
  let found: { readonly key: string; readonly createdAt: string } | null = null;
  for (const [key, draft] of Object.entries(drafts)) {
    if (!isNewTaskDraftKey(key) || !draft.text.startsWith(ONBOARDING_PROMPT_OPENING)) continue;
    if (
      draft.project?.environmentId !== project.environmentId ||
      draft.project.projectId !== project.projectId
    ) {
      continue;
    }
    const createdAt = draft.project.createdAt ?? "";
    if (found === null || createdAt > found.createdAt) found = { key, createdAt };
  }
  return found?.key ?? null;
}
