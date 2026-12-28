import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";

import {
  buildFilteredMasterBrief,
  computeRecommendedPinIds,
  computeRecommendedSettleIds,
  resolveThreadIntelScopeTarget,
  shouldAutoStartTopicInsights,
} from "./threadIntelDialogState";

describe("threadIntelDialogState.buildFilteredMasterBrief", () => {
  const sample: ThreadIntelTopicInsightsResult = {
    topic: "elements search",
    lens: "pm_overview",
    mode: "llm",
    modelLabel: "claude-haiku-5-5",
    generatedAt: "2026-12-07T19:30:00.000Z",
    durationMs: 750,
    totalThreadsScanned: 42,
    executiveSummary: "Two core tracks cover search UX and diamonds synthesis.",
    healthSignal: "ready_to_consolidate",
    threads: [
      {
        threadId: ThreadId.make("t-1"),
        projectId: ProjectId.make("p-1"),
        title: "Search UX Redesign",
        projectTitle: "elements",
        status: "active",
        pinned: true,
        updatedAt: "2026-12-07T18:00:00.000Z",
        branch: "staging",
        openPrCount: 1,
        mergedPrCount: 0,
        relevance: "core",
        workState: "in_progress",
        oneLineTakeaway: "Fuzzy find + Ask AI in search bar",
        recommendedAction: "pin_now",
        recommendedReason: "Active P0",
      },
      {
        threadId: ThreadId.make("t-2"),
        projectId: ProjectId.make("p-1"),
        title: "Old Noisy Thread",
        projectTitle: "elements",
        status: "settled",
        pinned: false,
        updatedAt: "2026-12-01T18:00:00.000Z",
        branch: null,
        openPrCount: 0,
        mergedPrCount: 0,
        relevance: "tangential",
        workState: "done_or_duplicate",
        oneLineTakeaway: "Superseded experiment",
        recommendedAction: "settle",
        recommendedReason: "Duplicate",
      },
    ],
    diamonds: [
      {
        id: "D1",
        title: "Context Basket Re-synthesis",
        summary: "Let users exclude noisy threads before launching master thread",
        leverageScore: 9.1,
        effort: "low",
        state: "ready_to_wire",
        evidenceQuote: "simplify context manipulation",
        sourceThreadIds: [ThreadId.make("t-1")],
        suggestedPrompt: "Build context basket",
      },
      {
        id: "D2",
        title: "Noise-only idea",
        summary: "From excluded thread",
        leverageScore: 5.0,
        effort: "high",
        state: "unbuilt_idea",
        evidenceQuote: "old note",
        sourceThreadIds: [ThreadId.make("t-2")],
        suggestedPrompt: "Ignore",
      },
    ],
    consolidations: [],
    priorities: [
      {
        rank: 1,
        tier: "P0",
        title: "Ship AI Search Bar",
        whyNow: "Daily friction",
        nextStep: "Wire RPC and UI",
        threadIds: [ThreadId.make("t-1")],
        suggestedPrompt: "Ship AI search",
      },
    ],
    decisionsNeeded: [],
    masterBriefPrompt: "FULL_DEFAULT_BRIEF",
    fallbackReason: null,
  };

  it("uses server masterBriefPrompt when all threads are selected", () => {
    expect(buildFilteredMasterBrief(sample, new Set(["t-1", "t-2"]))).toBe("FULL_DEFAULT_BRIEF");
  });

  it("filters threads, priorities, and diamonds when user excludes noisy threads", () => {
    const filtered = buildFilteredMasterBrief(sample, new Set(["t-1"]));
    expect(filtered).toContain("Selected Threads (1 of 2)");
    expect(filtered).toContain("Search UX Redesign");
    expect(filtered).not.toContain("Old Noisy Thread");
    expect(filtered).toContain("Context Basket Re-synthesis");
    expect(filtered).not.toContain("Noise-only idea");
  });

  it("gates auto-start on canRunInsights and filters bulk pin/settle recommendations by selection and feedback", () => {
    expect(
      shouldAutoStartTopicInsights({
        open: true,
        topic: "elements search",
        environmentId: EnvironmentId.make("env-1"),
        canRunInsights: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoStartTopicInsights({
        open: true,
        topic: "elements search",
        environmentId: EnvironmentId.make("env-1"),
        canRunInsights: true,
      }),
    ).toBe(true);

    const activeSample: ThreadIntelTopicInsightsResult = {
      ...sample,
      threads: [
        { ...sample.threads[0]!, pinned: false },
        { ...sample.threads[1]!, status: "active" },
      ],
      consolidations: [
        {
          id: "C1",
          title: "Merge duplicates",
          rationale: "Overlap",
          threadIds: [ThreadId.make("t-1"), ThreadId.make("t-2")],
          keepThreadId: ThreadId.make("t-1"),
          settleThreadIds: [ThreadId.make("t-2")],
          consolidatedPrompt: "Merge",
        },
      ],
    };

    // Unchecked t-2 must not be settled via consolidations.
    expect(
      computeRecommendedSettleIds({
        result: activeSample,
        selectedThreadIds: new Set(["t-1"]),
        settledFeedbackIds: new Set(),
      }),
    ).toEqual([]);

    // Selected t-2 is recommended until settledFeedbackIds records completion.
    expect(
      computeRecommendedSettleIds({
        result: activeSample,
        selectedThreadIds: new Set(["t-1", "t-2"]),
        settledFeedbackIds: new Set(),
      }),
    ).toEqual(["t-2"]);
    expect(
      computeRecommendedSettleIds({
        result: activeSample,
        selectedThreadIds: new Set(["t-1", "t-2"]),
        settledFeedbackIds: new Set(["t-2"]),
      }),
    ).toEqual([]);

    // Pin recommendations drop once pinnedFeedbackIds records completion.
    expect(
      computeRecommendedPinIds({
        result: activeSample,
        selectedThreadIds: new Set(["t-1", "t-2"]),
        pinnedFeedbackIds: new Set(),
      }),
    ).toEqual(["t-1"]);
    expect(
      computeRecommendedPinIds({
        result: activeSample,
        selectedThreadIds: new Set(["t-1", "t-2"]),
        pinnedFeedbackIds: new Set(["t-1"]),
      }),
    ).toEqual([]);
  });

  it("routes thread intel scope to the owning connected environment and strips foreign projectIds", () => {
    const envPrimary = EnvironmentId.make("env-primary");
    const envRemote = EnvironmentId.make("env-remote");
    const projPrimary = ProjectId.make("proj-primary");
    const projRemote = ProjectId.make("proj-remote");

    // Project scoped strictly on secondary environment must route to secondary environment.
    expect(
      resolveThreadIntelScopeTarget({
        preferredEnvironmentId: envPrimary,
        connectedEnvironmentIds: [envPrimary, envRemote],
        scopedProjectRefs: [{ environmentId: envRemote, projectId: projRemote }],
      }),
    ).toEqual({
      environmentId: envRemote,
      projectIds: [projRemote],
    });

    // Multi-environment group keeps preferred environment and excludes foreign project IDs.
    expect(
      resolveThreadIntelScopeTarget({
        preferredEnvironmentId: envPrimary,
        connectedEnvironmentIds: [envPrimary, envRemote],
        scopedProjectRefs: [
          { environmentId: envPrimary, projectId: projPrimary },
          { environmentId: envRemote, projectId: projRemote },
        ],
      }),
    ).toEqual({
      environmentId: envPrimary,
      projectIds: [projPrimary],
    });
  });
});
