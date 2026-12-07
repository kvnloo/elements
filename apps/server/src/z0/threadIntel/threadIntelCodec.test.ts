import { describe, expect, it } from "vite-plus/test";
import { MessageId, ProjectId, ThreadId } from "@t3tools/contracts";

import {
  buildAskSearchPrompt,
  buildFallbackAskSearchResult,
  buildFallbackTopicInsightsResult,
  buildTopicInsightsPrompt,
  parseAskSearchOutput,
  parseTopicInsightsOutput,
  type ThreadCorpusRecord,
} from "./threadIntelCodec.ts";

const makeRecord = (
  overrides: Omit<Partial<ThreadCorpusRecord>, "threadId"> & { threadId: string; title: string },
): ThreadCorpusRecord => ({
  projectId: ProjectId.make("proj-home"),
  projectTitle: "home",
  branch: "main",
  status: "active",
  pinned: false,
  updatedAt: "2026-12-07T18:00:00.000Z",
  createdAt: "2026-12-06T12:00:00.000Z",
  latestRunStatus: "completed",
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  openPrCount: 0,
  mergedPrCount: 0,
  prSummary: "",
  messageCount: 6,
  firstUserMessage: "",
  latestUserMessage: "",
  latestAssistantMessage: "",
  hitSnippet: null,
  hitMessageId: null,
  hitCount: 0,
  fuzzyScore: 0.65,
  ...overrides,
  threadId: ThreadId.make(overrides.threadId),
});

describe("threadIntelCodec", () => {
  const candidates: ReadonlyArray<ThreadCorpusRecord> = [
    makeRecord({
      threadId: "t-savings",
      title: "Small Model Savings and Missed Ideas",
      firstUserMessage: "Did we wire up the small language model that saves 95% of token costs?",
      latestAssistantMessage:
        "Verified Qwen3.5-4B 99.17% token savings and harvested last 7 days of diamonds.",
      hitSnippet: "…Qwen3.5-4B cut token burn by 95%…",
      hitMessageId: MessageId.make("m-1"),
      hitCount: 3,
      openPrCount: 1,
    }),
    makeRecord({
      threadId: "t-ux",
      title: "Elements App UX Audit and Redesign",
      status: "settled",
      mergedPrCount: 2,
      firstUserMessage: "Audit the mobile search bar, card swipe redesign, and liquid glass.",
      latestAssistantMessage: "Shipped #136 and #138 to S25.",
    }),
  ];

  it("parses tagged LLM askSearch output and drops hallucinated thread IDs", () => {
    const prompt = buildAskSearchPrompt({
      query: "where did we cut token burn by 95%",
      candidates,
      limit: 5,
    });
    expect(prompt).toContain("t-savings");

    const parsed = parseAskSearchOutput(
      [
        "SUMMARY: You discussed cutting token costs with Qwen3.5-4B in Small Model Savings and Missed Ideas.",
        "TOPIC: token cost optimization",
        "MATCH: t-savings | 0.94 | Covers the Qwen3.5-4B 95% token savings session and diamonds audit.",
        "MATCH: t-hallucinated-999 | 0.88 | Fake ID that must be filtered out.",
      ].join("\n"),
      candidates,
      {
        query: "where did we cut token burn by 95%",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 412,
      },
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.mode).toBe("llm");
    expect(parsed!.matches).toHaveLength(1);
    expect(parsed!.matches[0]!.threadId).toBe("t-savings");
    expect(parsed!.matches[0]!.confidence).toBe(0.94);
    expect(parsed!.matches[0]!.messageId).toBe("m-1");
    expect(parsed!.suggestedTopic).toBe("token cost optimization");
  });

  it("also parses JSON askSearch output cleanly", () => {
    const parsed = parseAskSearchOutput(
      JSON.stringify({
        summary: "Found your UX redesign thread.",
        topic: "elements mobile ux",
        matches: [{ threadId: "t-ux", confidence: 0.91, why: "Mobile swipe & search audit" }],
      }),
      candidates,
      {
        query: "mobile swipe redesign",
        limit: 5,
        modelLabel: "gpt-6-luna",
        totalThreadsScanned: 2,
        durationMs: 250,
      },
    );
    expect(parsed?.matches[0]?.threadId).toBe("t-ux");
    expect(parsed?.matches[0]?.linkedPrCount).toBe(2);
  });

  it("parses tagged topicInsights output, ranks diamonds, preserves forced threads, and builds master brief", () => {
    const forced = makeRecord({
      threadId: "t-forced",
      title: "Forced Context Note",
      forcedInclude: true,
    });
    const pool = [...candidates, forced];
    const prompt = buildTopicInsightsPrompt({
      topic: "elements velocity",
      lens: "diamonds",
      candidates: pool,
    });
    expect(prompt).toContain("user_pinned_to_context");

    const raw = [
      "HEALTH: ready_to_consolidate",
      "SUMMARY: Two overlapping tracks cover mobile UX and token velocity; consolidating unlocks immediate flow.",
      "THREAD: t-savings | core | in_progress | pin_now | Wired Qwen3.5-4B savings and mined 7d diamonds | Has open PR",
      "THREAD: t-ux | supporting | shipping | settle | Shipped mobile swipe & sparks to S25 | Already landed",
      "DIAMOND: Wire Qwen3.5-4B local offload | 9.2 | low | ready_to_wire | t-savings | Cut token spend by 95% | Qwen3.5-4B 99.17% token savings | Wire Qwen3.5-4B into the default router",
      "DIAMOND: Unify mobile search bar | 7.8 | medium | half_built | t-ux | Add semantic search | Audit the mobile search bar | Add AI finder to search bar",
      "CONSOLIDATE: Merge UX & Velocity Tracks | t-savings | t-ux | t-savings,t-ux | Avoid duplicate work | Consolidate t-savings and t-ux",
      "PRIORITY: P0 | Ship local SLM routing | t-savings | Cuts burn immediately | Merge open PR | Merge and verify SLM routing",
      "DECISION: Pick default mobile search model | Haiku ; Flash ; Local SLM | t-savings,t-ux",
    ].join("\n");

    const parsed = parseTopicInsightsOutput(raw, pool, {
      topic: "elements velocity",
      lens: "diamonds",
      modelLabel: "claude-haiku-5-5",
      generatedAt: "2026-12-07T19:00:00.000Z",
      durationMs: 850,
      totalThreadsScanned: 3,
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("ready_to_consolidate");
    // Forced thread must be preserved even if LLM omitted a THREAD line for it
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings", "t-ux", "t-forced"]);
    expect(parsed!.diamonds).toHaveLength(2);
    expect(parsed!.diamonds[0]!.leverageScore).toBe(9.2);
    expect(parsed!.consolidations[0]!.keepThreadId).toBe("t-savings");
    expect(parsed!.consolidations[0]!.settleThreadIds).toEqual(["t-ux"]);
    expect(parsed!.priorities[0]!.tier).toBe("P0");
    expect(parsed!.decisionsNeeded[0]!.options).toEqual(["Haiku", "Flash", "Local SLM"]);
    expect(parsed!.masterBriefPrompt).toContain("# Topic Consolidation Brief: elements velocity");
    expect(parsed!.masterBriefPrompt).toContain("t-savings");
  });

  it("builds useful deterministic fallbacks when LLM is unavailable", () => {
    const askFallback = buildFallbackAskSearchResult({
      query: "token savings",
      candidates,
      limit: 5,
      totalThreadsScanned: 2,
      fallbackReason: "No provider configured",
      durationMs: 12,
    });
    expect(askFallback.mode).toBe("fuzzy_fallback");
    expect(askFallback.matches.length).toBeGreaterThan(0);

    const topicFallback = buildFallbackTopicInsightsResult({
      topic: "elements",
      lens: "pm_overview",
      candidates,
      generatedAt: "2026-12-07T19:00:00.000Z",
      durationMs: 18,
      totalThreadsScanned: 2,
      fallbackReason: "Rate limited",
    });
    expect(topicFallback.mode).toBe("fuzzy_fallback");
    expect(topicFallback.threads).toHaveLength(2);
    expect(topicFallback.priorities.length).toBeGreaterThan(0);
    expect(topicFallback.masterBriefPrompt).toContain("elements");
  });
});
