import { describe, expect, it } from "vite-plus/test";

import {
  detectShellTrigger,
  parseShellDraft,
  pickHomeComposerProject,
  resolveHomeComposerIntent,
  shellMenuShells,
  shellTaskPrompt,
} from "./homeComposerIntent";

describe("shell drafts", () => {
  it("opens the shell menu only for a leading $", () => {
    expect(detectShellTrigger("$")).toEqual({ query: "" });
    expect(detectShellTrigger("$Zs")).toEqual({ query: "zs" });
    expect(detectShellTrigger("use $skill")).toBeNull();
    expect(detectShellTrigger("$zsh ls")).toBeNull();
  });

  it("lists matching shells with the preferred one first", () => {
    expect(shellMenuShells("", null)).toEqual(["bash", "zsh", "fish"]);
    expect(shellMenuShells("", "fish")).toEqual(["fish", "bash", "zsh"]);
    expect(shellMenuShells("z", "fish")).toEqual(["zsh"]);
    expect(shellMenuShells("x", null)).toEqual([]);
  });

  it("parses $shell command and falls back to the preferred shell", () => {
    expect(parseShellDraft("$zsh ls -la", null)).toEqual({ shell: "zsh", command: "ls -la" });
    expect(parseShellDraft("$ pwd", "fish")).toEqual({ shell: "fish", command: "pwd" });
    expect(parseShellDraft("$ pwd", null)).toEqual({ shell: "bash", command: "pwd" });
    expect(parseShellDraft("$zsh", null)).toBeNull();
    expect(parseShellDraft("echo $HOME", null)).toBeNull();
  });

  it("resolves a shell draft to a shell intent that seeds a fenced prompt", () => {
    expect(resolveHomeComposerIntent("$bash uname -a")).toEqual({
      kind: "shell",
      shell: "bash",
      command: "uname -a",
    });
    expect(shellTaskPrompt("bash", "uname -a")).toContain("```bash\nuname -a\n```");
  });
});

const keyOf = (project: { environmentId: string; id: string }) =>
  `${project.environmentId}:${project.id}`;
const projects = [
  { environmentId: "e1", id: "a" },
  { environmentId: "e1", id: "b" },
  { environmentId: "e2", id: "c" },
];

describe("resolveHomeComposerIntent", () => {
  it("opens usage limits for /usage and /usage-limits, in any case with padding", () => {
    expect(resolveHomeComposerIntent("/usage")).toEqual({ kind: "usage" });
    expect(resolveHomeComposerIntent("  /Usage-Limits\n")).toEqual({ kind: "usage" });
  });

  it("does not treat a longer prompt that mentions /usage as the shortcut", () => {
    expect(resolveHomeComposerIntent("/usage report please").kind).toBe("new-task");
  });

  it("ignores blank drafts and starts a task for anything else", () => {
    expect(resolveHomeComposerIntent("  \n")).toEqual({ kind: "empty" });
    expect(resolveHomeComposerIntent("fix the build")).toEqual({
      kind: "new-task",
      prompt: "fix the build",
    });
  });
});

describe("pickHomeComposerProject", () => {
  const pick = (over: {
    threads?: ReadonlyArray<{ environmentId: string; projectId: string; updatedAt: string }>;
    selectedEnvironmentId?: string | null;
    selectedProjectKey?: string | null;
  }) =>
    pickHomeComposerProject({
      projects,
      threads: over.threads ?? [],
      selectedEnvironmentId: over.selectedEnvironmentId ?? null,
      selectedProjectKey: over.selectedProjectKey ?? null,
      keyOf,
    });

  it("prefers the project filter", () => {
    expect(pick({ selectedProjectKey: "e2:c" })?.id).toBe("c");
  });

  it("falls back to the project of the newest thread in scope", () => {
    const threads = [
      { environmentId: "e1", projectId: "a", updatedAt: "2026-01-01" },
      { environmentId: "e1", projectId: "b", updatedAt: "2026-02-01" },
      { environmentId: "e2", projectId: "c", updatedAt: "2026-03-01" },
    ];
    expect(pick({ threads, selectedEnvironmentId: "e1" })?.id).toBe("b");
  });

  it("falls back to the first project in the environment, or null when none", () => {
    expect(pick({ selectedEnvironmentId: "e2" })?.id).toBe("c");
    expect(pick({ selectedEnvironmentId: "e9" })).toBeNull();
  });
});
