import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { findOnboardingDraftKey, openOnboardingDraft } from "./onboardingDraft";
import { buildVisualOnboardingPrompt } from "./onboardingPrompt";

const env = "env-1" as EnvironmentId;
const proj = "proj-1" as ProjectId;
const target = { environmentId: env, projectId: proj };
const stamp = (createdAt: string, projectId = proj) => ({
  environmentId: env,
  projectId,
  createdAt,
});

describe("findOnboardingDraftKey", () => {
  const text = buildVisualOnboardingPrompt();

  it("returns null when no onboarding draft exists", () => {
    expect(findOnboardingDraftKey({}, target)).toBeNull();
    expect(
      findOnboardingDraftKey(
        { "new-task:a": { text: "hello", project: stamp("2026-01-01") } },
        target,
      ),
    ).toBeNull();
  });

  it("reuses the newest onboarding draft for the project", () => {
    const drafts = {
      "new-task:old": { text, project: stamp("2026-01-01T00:00:00Z") },
      "new-task:new": { text, project: stamp("2026-01-02T00:00:00Z") },
    };
    expect(findOnboardingDraftKey(drafts, target)).toBe("new-task:new");
  });

  it("ignores other projects and non-new-task keys", () => {
    const drafts = {
      "new-task:other": { text, project: stamp("2026-01-03", "proj-2" as ProjectId) },
      "thread:abc": { text, project: stamp("2026-01-04") },
    };
    expect(findOnboardingDraftKey(drafts, target)).toBeNull();
  });
});

describe("openOnboardingDraft", () => {
  const text = buildVisualOnboardingPrompt();

  it("reopens an edited draft without creating or reseeding", () => {
    const create = vi.fn(() => "new-task:fresh");
    const seed = vi.fn();
    const drafts = { "new-task:a": { text: `${text}\nmy edits`, project: stamp("2026-01-01") } };
    expect(openOnboardingDraft(drafts, target, create, seed)).toBe("new-task:a");
    expect(create).not.toHaveBeenCalled();
    expect(seed).not.toHaveBeenCalled();
  });

  it("creates and seeds when none exists", () => {
    const seed = vi.fn();
    expect(openOnboardingDraft({}, target, () => "new-task:fresh", seed)).toBe("new-task:fresh");
    expect(seed).toHaveBeenCalledWith("new-task:fresh");
  });
});
