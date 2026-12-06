import { parseZ0ActionText, type Z0TextAction } from "../actions/z0ActionText";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";

/** What pressing Send on the home composer does. The home surface has no thread, so a prompt starts a new task. */
export type HomeComposerIntent =
  | { readonly kind: "empty" }
  | { readonly kind: "usage" }
  | { readonly kind: "z0-action"; readonly action: Z0TextAction }
  | { readonly kind: "new-task"; readonly prompt: string };

/** `/usage` is the home shortcut; the thread composer's `/usage-limits` keeps working too. */
export function isHomeUsageShortcut(text: string): boolean {
  return text.trim().toLowerCase() === "/usage" || isUsageLimitsCommand(text);
}

export function resolveHomeComposerIntent(text: string): HomeComposerIntent {
  if (isHomeUsageShortcut(text)) return { kind: "usage" };
  const action = parseZ0ActionText(text);
  if (action) return { kind: "z0-action", action };
  if (text.trim() === "") return { kind: "empty" };
  return { kind: "new-task", prompt: text };
}

export interface HomeComposerProjectCandidate {
  readonly environmentId: string;
  readonly id: string;
}

/**
 * The project a home prompt lands in: the list's project filter wins, then the project of the
 * most recently updated thread in scope, then the first project in scope.
 */
export function pickHomeComposerProject<P extends HomeComposerProjectCandidate>(input: {
  readonly projects: ReadonlyArray<P>;
  readonly threads: ReadonlyArray<{
    readonly environmentId: string;
    readonly projectId: string;
    readonly updatedAt: string;
  }>;
  readonly selectedEnvironmentId: string | null;
  readonly selectedProjectKey: string | null;
  readonly keyOf: (project: P) => string;
}): P | null {
  const inScope = input.projects.filter(
    (project) =>
      input.selectedEnvironmentId === null || project.environmentId === input.selectedEnvironmentId,
  );
  const filtered =
    input.selectedProjectKey === null
      ? undefined
      : inScope.find((project) => input.keyOf(project) === input.selectedProjectKey);
  if (filtered) return filtered;
  const newest = input.threads
    .filter((thread) =>
      inScope.some(
        (project) =>
          project.environmentId === thread.environmentId && project.id === thread.projectId,
      ),
    )
    .reduce<(typeof input.threads)[number] | null>(
      (best, thread) => (best === null || thread.updatedAt > best.updatedAt ? thread : best),
      null,
    );
  if (newest) {
    const project = inScope.find(
      (candidate) =>
        candidate.environmentId === newest.environmentId && candidate.id === newest.projectId,
    );
    if (project) return project;
  }
  return inScope[0] ?? null;
}
