import { describe, expect, it } from "vite-plus/test";
import { ProjectId, ThreadId, type ThreadIntelTopicInsightsResult } from "@t3tools/contracts";

import { buildFilteredMasterBrief } from "./threadIntelDialogState";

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
});
