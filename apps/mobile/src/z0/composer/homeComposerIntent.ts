import { parseZ0ActionText, type Z0TextAction } from "../actions/z0ActionText";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";

/** Shared draft key for the permanent Home bottom composer. */
export const HOME_COMPOSER_DRAFT_KEY = "z0-home-composer";

/** What pressing Send on the home composer does. The home surface has no thread, so a prompt starts a new task. */
export type HomeComposerIntent =
  | { readonly kind: "empty" }
  | { readonly kind: "usage" }
  | { readonly kind: "z0-action"; readonly action: Z0TextAction }
  | { readonly kind: "shell"; readonly shell: ShellName; readonly command: string }
  | { readonly kind: "new-task"; readonly prompt: string };

export const SHELLS = ["bash", "zsh", "fish"] as const;
export type ShellName = (typeof SHELLS)[number];

/**
 * `$` opens the shell menu only as the first character of the draft: a mid-sentence `$` stays the
 * skill trigger. `query` is what follows `$` while the user is still choosing the shell.
 */
export function detectShellTrigger(text: string): { readonly query: string } | null {
  const match = /^\$([a-z]*)$/i.exec(text);
  return match ? { query: (match[1] ?? "").toLowerCase() } : null;
}

/** Shells matching the query, the user's own first. */
export function shellMenuShells(query: string, preferred: ShellName | null): ShellName[] {
  const ordered = preferred ? [preferred, ...SHELLS.filter((s) => s !== preferred)] : [...SHELLS];
  return ordered.filter((shell) => shell.startsWith(query));
}

/** `$zsh ls -la` runs `ls -la` in zsh; a bare `$ ls` uses the preferred shell. */
export function parseShellDraft(
  text: string,
  preferred: ShellName | null,
): { readonly shell: ShellName; readonly command: string } | null {
  const match = /^\$(bash|zsh|fish)?\s+(\S[\s\S]*)$/i.exec(text.trim());
  if (!match) return null;
  const shell = (match[1]?.toLowerCase() as ShellName | undefined) ?? preferred ?? "bash";
  return { shell, command: (match[2] ?? "").trim() };
}

/** The prompt a shell draft seeds a new task with. */
export function shellTaskPrompt(shell: ShellName, command: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model prompt, not UI copy
  return `Run this ${shell} command and show me the output:\n\n\`\`\`${shell}\n${command}\n\`\`\``;
}

/** `/usage` is the home shortcut; the thread composer's `/usage-limits` keeps working too. */
export function isHomeUsageShortcut(text: string): boolean {
  return text.trim().toLowerCase() === "/usage" || isUsageLimitsCommand(text);
}

export function resolveHomeComposerIntent(
  text: string,
  preferredShell: ShellName | null = null,
): HomeComposerIntent {
  if (isHomeUsageShortcut(text)) return { kind: "usage" };
  const action = parseZ0ActionText(text);
  if (action) return { kind: "z0-action", action };
  const shell = parseShellDraft(text, preferredShell);
  if (shell) return { kind: "shell", ...shell };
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
