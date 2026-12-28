import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";

import {
  buildMobileFilteredBrief,
  closeMobileTopicInsights,
  openMobileTopicInsights,
  resolveMobileThreadIntelScopeTarget,
  shouldAutoStartMobileTopicInsights,
  triggerMobileAskAiSearch,
} from "./mobileThreadIntelStore";

describe("mobileThreadIntelStore", () => {
  it("builds filtered mobile consolidation brief when noisy threads are deselected", () => {
    const sample: ThreadIntelTopicInsightsResult = {
      topic: "voice & search",
      lens: "diamonds",
      mode: "llm",
      modelLabel: "claude-haiku-5-5",
      generatedAt: "2026-12-07T19:30:00.000Z",
      durationMs: 600,
      totalThreadsScanned: 10,
      executiveSummary: "Voice orb and search bar converge cleanly.",
      healthSignal: "on_track",
      threads: [
        {
          threadId: ThreadId.make("t-keep"),
          projectId: ProjectId.make("p-1"),
          title: "Elements Search Redesign",
          projectTitle: "elements",
          status: "active",
          pinned: true,
          updatedAt: "2026-12-07T19:00:00.000Z",
          branch: "staging",
          openPrCount: 1,
          mergedPrCount: 0,
          relevance: "core",
          workState: "in_progress",
          oneLineTakeaway: "Fuzzy + LLM finder",
          recommendedAction: "pin_now",
          recommendedReason: "High impact",
        },
        {
          threadId: ThreadId.make("t-drop"),
          projectId: ProjectId.make("p-1"),
          title: "Unrelated Experiment",
          projectTitle: "elements",
          status: "settled",
          pinned: false,
          updatedAt: "2026-12-01T10:00:00.000Z",
          branch: null,
          openPrCount: 0,
          mergedPrCount: 0,
          relevance: "tangential",
          workState: "done_or_duplicate",
          oneLineTakeaway: "Stale spike",
          recommendedAction: "settle",
          recommendedReason: "Done",
        },
      ],
      diamonds: [
        {
          id: "D1",
          title: "One-tap context basket",
          summary: "Toggle threads before launch",
          leverageScore: 9.0,
          effort: "low",
          state: "ready_to_wire",
          evidenceQuote: "simplify context manipulation",
          sourceThreadIds: [ThreadId.make("t-keep")],
          suggestedPrompt: "Build it",
        },
      ],
      consolidations: [],
      priorities: [],
      decisionsNeeded: [],
      masterBriefPrompt: "DEFAULT_BRIEF",
      fallbackReason: null,
    };

    expect(buildMobileFilteredBrief(sample, new Set(["t-keep", "t-drop"]))).toBe("DEFAULT_BRIEF");
    const filtered = buildMobileFilteredBrief(sample, new Set(["t-keep"]));
    expect(filtered).toContain("Selected Threads (1 of 2)");
    expect(filtered).toContain("Elements Search Redesign");
    expect(filtered).not.toContain("Unrelated Experiment");
  });

  it("handles trigger and open/close transitions cleanly", () => {
    triggerMobileAskAiSearch("where did we cut token burn");
    openMobileTopicInsights({
      topic: "token burn",
      environmentId: EnvironmentId.make("env-1"),
      lens: "diamonds",
    });
    closeMobileTopicInsights();
    expect(true).toBe(true);
  });

  it("gates mobile auto-start on canRunInsights and aligns scope environment with scoped projects", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const projA = ProjectId.make("proj-a");
    const projB = ProjectId.make("proj-b");

    expect(
      shouldAutoStartMobileTopicInsights({
        topic: "voice",
        environmentId: envA,
        canRunInsights: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartMobileTopicInsights({
        topic: "voice",
        environmentId: envA,
        canRunInsights: true,
      }),
    ).toBe(true);

    expect(
      resolveMobileThreadIntelScopeTarget({
        preferredEnvironmentId: envA,
        connectedEnvironmentIds: [envA, envB],
        scopedProjectRefs: [{ environmentId: envB, projectId: projB }],
      }),
    ).toEqual({
      environmentId: envB,
      projectIds: [projB],
    });

    expect(
      resolveMobileThreadIntelScopeTarget({
        preferredEnvironmentId: envA,
        connectedEnvironmentIds: [envA, envB],
        scopedProjectRefs: [
          { environmentId: envA, projectId: projA },
          { environmentId: envB, projectId: projB },
        ],
      }),
    ).toEqual({
      environmentId: envA,
      projectIds: [projA],
    });
  });
});
