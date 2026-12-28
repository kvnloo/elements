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

  it("tolerates markdown fences, bullets, bold prefixes, backticks, and [id=...] tokens", () => {
    const askParsed = parseAskSearchOutput(
      [
        "```text",
        "- **SUMMARY:** Found token savings and UX threads.",
        "- TOPIC: token savings",
        "1. MATCH: [id=t-savings] | 0.93 | Echoed bracketed id tag from prompt.",
        "* MATCH: `t-ux` | 0.81 | Wrapped thread ID in backticks.",
        "```",
      ].join("\n"),
      candidates,
      {
        query: "token savings",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 120,
      },
    );
    expect(askParsed).not.toBeNull();
    expect(askParsed!.matches.map((m) => m.threadId)).toEqual(["t-savings", "t-ux"]);

    const topicParsed = parseTopicInsightsOutput(
      [
        "```",
        "- **HEALTH:** ready_to_consolidate",
        "- SUMMARY: Both threads overlap.",
        "- THREAD: [id=t-savings] | core | in_progress | pin_now | Savings thread | Open PR",
        "- THREAD: `t-ux` | supporting | shipping | settle | UX thread | Landed",
        "- DIAMOND: Wire local router | 9.0 | low | ready_to_wire | [id=t-savings], `t-ux` | Cut spend | 95% savings | Wire it",
        "- CONSOLIDATE: Merge tracks | [id=t-savings] | [`t-ux`] | [t-savings, t-ux] | Overlap | Merge both",
        "- PRIORITY: P0 | Ship router | [id=t-savings] | Immediate savings | Merge PR | Merge PR",
        "```",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 310,
        totalThreadsScanned: 2,
      },
    );
    expect(topicParsed).not.toBeNull();
    expect(topicParsed!.threads.map((t) => t.threadId)).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.diamonds[0]!.sourceThreadIds).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.consolidations[0]!.keepThreadId).toBe("t-savings");
    expect(topicParsed!.consolidations[0]!.settleThreadIds).toEqual(["t-ux"]);
    expect(topicParsed!.priorities[0]!.threadIds).toEqual(["t-savings"]);
  });

  it("parses multiple bracketed [id=...] tokens in comma- and semicolon-separated thread ID lists", () => {
    const topicParsed = parseTopicInsightsOutput(
      [
        "HEALTH: ready_to_consolidate",
        "SUMMARY: Multiple bracketed tokens should all parse cleanly.",
        "THREAD: [id=t-savings] | core | in_progress | pin_now | Savings thread | Open PR",
        "THREAD: [id=t-ux] | supporting | shipping | settle | UX thread | Shipped",
        "DIAMOND: Wire router | 9.0 | low | ready_to_wire | [id=t-savings], [id=t-ux] | Cut spend | 95% savings | Wire it",
        "CONSOLIDATE: Merge tracks | [id=t-savings] | [[id=t-ux]] | [[id=t-savings], [id=t-ux]] | Overlap | Merge both",
        "PRIORITY: P0 | Ship router | [id=t-savings]; [id=t-ux] | Immediate savings | Merge PR | Merge PR",
        "DECISION: Default backend | Haiku ; Flash | [id=t-savings], [id=t-ux]",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 280,
        totalThreadsScanned: 2,
      },
    );
    expect(topicParsed).not.toBeNull();
    expect(topicParsed!.diamonds[0]!.sourceThreadIds).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.consolidations[0]!.settleThreadIds).toEqual(["t-ux"]);
    expect(topicParsed!.consolidations[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.priorities[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.decisionsNeeded[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
  });

  it("tolerates bold directive prefixes with colons outside markers and blockquote prefixes", () => {
    const askParsed = parseAskSearchOutput(
      [
        "> **SUMMARY**: Found token savings and UX threads.",
        "> __TOPIC__: token savings",
        "> **MATCH**: [id=t-savings] | 0.94 | Bold directive with colon outside markers.",
        "> > - **MATCH**: [id=t-ux] | 0.82 | Nested blockquote with bullet and bold prefix.",
      ].join("\n"),
      candidates,
      {
        query: "token savings",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 140,
      },
    );
    expect(askParsed).not.toBeNull();
    expect(askParsed!.answerSummary).toBe("Found token savings and UX threads.");
    expect(askParsed!.suggestedTopic).toBe("token savings");
    expect(askParsed!.matches.map((m) => m.threadId)).toEqual(["t-savings", "t-ux"]);

    const topicParsed = parseTopicInsightsOutput(
      [
        "> **HEALTH**: ready_to_consolidate",
        "> **SUMMARY**: Ready to merge both tracks.",
        "> - **THREAD**: [id=t-savings] | core | in_progress | pin_now | Savings thread | Open PR",
        "> 2. __THREAD__: `t-ux` | supporting | shipping | settle | UX thread | Shipped",
        "> **DIAMOND**: Wire router | 9.1 | low | ready_to_wire | [id=t-savings], [id=t-ux] | Cut spend | 95% savings | Wire it",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 290,
        totalThreadsScanned: 2,
      },
    );
    expect(topicParsed).not.toBeNull();
    expect(topicParsed!.healthSignal).toBe("ready_to_consolidate");
    expect(topicParsed!.executiveSummary).toBe("Ready to merge both tracks.");
    expect(topicParsed!.threads.map((t) => t.threadId)).toEqual(["t-savings", "t-ux"]);
    expect(topicParsed!.diamonds[0]!.sourceThreadIds).toEqual(["t-savings", "t-ux"]);
  });

  it("does not misparse colon-less bold prose as directives (Probes 1A & 1B)", () => {
    const topicParsed = parseTopicInsightsOutput(
      [
        "HEALTH: on_track",
        "SUMMARY: Savings track is moving cleanly.",
        "**Health** checks are still running on CI.",
        "__Summary__ above covers the active tracks.",
        "- **Decision** was already made last week.",
        "> **Priority** notes below are optional.",
        "THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 250,
        totalThreadsScanned: 2,
      },
    );
    expect(topicParsed).not.toBeNull();
    expect(topicParsed!.healthSignal).toBe("on_track");
    expect(topicParsed!.executiveSummary).toBe("Savings track is moving cleanly.");
    expect(topicParsed!.decisionsNeeded).toEqual([]);
    expect(topicParsed!.priorities).toEqual([]);
    expect(topicParsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);

    const askParsed = parseAskSearchOutput(
      [
        "SUMMARY: Found the savings thread.",
        "TOPIC: token savings",
        "**Summary** notes below are optional.",
        "**Topic** ideas can wait.",
        "__Match__ quality is high.",
        "MATCH: t-savings | 0.92 | Relevant thread.",
      ].join("\n"),
      candidates,
      {
        query: "token savings",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 110,
      },
    );
    expect(askParsed).not.toBeNull();
    expect(askParsed!.answerSummary).toBe("Found the savings thread.");
    expect(askParsed!.suggestedTopic).toBe("token savings");
    expect(askParsed!.matches.map((m) => m.threadId)).toEqual(["t-savings"]);
  });

  it("parses whole-line bolded directives (Probe 1C)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "**HEALTH: on_track**",
        "**SUMMARY: Both tracks are clear.**",
        "**THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR**",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 260,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("on_track");
    expect(parsed!.executiveSummary).toBe("Both tracks are clear.");
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);
  });

  it("parses markdown heading directives while preserving inline emphasis and ignoring colon-less headings (Probe 1D)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "## **HEALTH**: on_track",
        "### SUMMARY: Found **savings** and UX tracks.",
        "## **Health** overview without colon",
        "THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 265,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("on_track");
    expect(parsed!.executiveSummary).toBe("Found **savings** and UX tracks.");
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);
  });

  it("parses bracketed [id= ...] tokens with internal whitespace in thread ID lists (Probe 1E)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "HEALTH: on_track",
        "SUMMARY: Tracks ready.",
        "THREAD: [id= t-savings] | core | in_progress | pin_now | Savings thread | Open PR",
        "CONSOLIDATE: Merge tracks | [id= t-savings] | [id= t-ux] | [[id= t-savings], [id = t-ux]] | Overlap | Merge both",
        "PRIORITY: P0 | Ship router | [id= t-savings]; [id= t-ux] | Immediate savings | Merge PR | Merge PR",
        "DECISION: Default backend | Haiku ; Flash | [id= t-savings], [id= t-ux]",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 270,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);
    expect(parsed!.consolidations[0]!.keepThreadId).toBe("t-savings");
    expect(parsed!.consolidations[0]!.settleThreadIds).toEqual(["t-ux"]);
    expect(parsed!.consolidations[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
    expect(parsed!.priorities[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
    expect(parsed!.decisionsNeeded[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
  });

  it("parses backtick-wrapped lists and bold-wrapped thread IDs (Probe 1F)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "HEALTH: on_track",
        "SUMMARY: Tracks ready.",
        "THREAD: **t-savings** | core | in_progress | pin_now | Savings thread | Open PR",
        "THREAD: __t-ux__ | supporting | shipping | settle | UX thread | Shipped",
        "DIAMOND: Wire router | 9.0 | low | ready_to_wire | `[t-savings, t-ux]` | Cut spend | 95% savings | Wire it",
        "CONSOLIDATE: Merge tracks | **t-savings** | [**t-ux**] | `t-savings`, `t-ux` | Overlap | Merge both",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 275,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings", "t-ux"]);
    expect(parsed!.diamonds[0]!.sourceThreadIds).toEqual(["t-savings", "t-ux"]);
    expect(parsed!.consolidations[0]!.keepThreadId).toBe("t-savings");
    expect(parsed!.consolidations[0]!.settleThreadIds).toEqual(["t-ux"]);
    expect(parsed!.consolidations[0]!.threadIds).toEqual(["t-savings", "t-ux"]);
  });

  it("ignores multi-span bold and underscore prose lines that start with directive keywords (Probes A1-1..A1-5)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "HEALTH: on_track",
        "SUMMARY: Real summary.",
        "**Health: CI green** — see **status page**",
        "**Summary: Q4 Notes** see **appendix**",
        "**Decision: adopt A** vs **Decision: adopt B**",
        "__Summary: Q4 Notes__ and __appendix__",
        "THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 280,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("on_track");
    expect(parsed!.executiveSummary).toBe("Real summary.");
    expect(parsed!.decisionsNeeded).toEqual([]);
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);

    const askParsed = parseAskSearchOutput(
      [
        "SUMMARY: Real answer.",
        "**Summary: side note** see **footnote**",
        "MATCH: t-savings | 0.9 | Savings thread",
      ].join("\n"),
      candidates,
      {
        query: "savings",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 120,
      },
    );
    expect(askParsed).not.toBeNull();
    expect(askParsed!.answerSummary).toBe("Real answer.");
    expect(askParsed!.matches.map((m) => m.threadId)).toEqual(["t-savings"]);
  });

  it("does not let empty bold or plain directive headers clobber prior parsed values (Probes A3-1..A3-2)", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "HEALTH: on_track",
        "SUMMARY: Real summary.",
        "**HEALTH:**",
        "**HEALTH**:",
        "**HEALTH:   **",
        "## **HEALTH:**",
        "## HEALTH:",
        "**SUMMARY:**",
        "**SUMMARY**:",
        "**SUMMARY:   **",
        "## **SUMMARY:**",
        "SUMMARY:",
        "THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR",
      ].join("\n"),
      candidates,
      {
        topic: "elements velocity",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 285,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("on_track");
    expect(parsed!.executiveSummary).toBe("Real summary.");
    expect(parsed!.threads.map((t) => t.threadId)).toEqual(["t-savings"]);

    const askParsed = parseAskSearchOutput(
      [
        "SUMMARY: Real answer.",
        "**SUMMARY:**",
        "**SUMMARY**:",
        "SUMMARY:",
        "MATCH: t-savings | 0.9 | Savings thread",
      ].join("\n"),
      candidates,
      {
        query: "savings",
        limit: 5,
        modelLabel: "claude-haiku-5-5",
        totalThreadsScanned: 2,
        durationMs: 125,
      },
    );
    expect(askParsed).not.toBeNull();
    expect(askParsed!.answerSummary).toBe("Real answer.");
  });

  it("parses whole-line bold directives that contain inner bold emphasis without breaking multi-span prose rejection", () => {
    const parsed = parseTopicInsightsOutput(
      [
        "**HEALTH: stalled**",
        "**SUMMARY: Fix **auth** regression before **Friday** cutoff**",
        "__DECISION: Ship __v2__ behind a flag__",
        "**Summary: Q4 Notes** see **appendix**",
        "THREAD: t-savings | core | in_progress | pin_now | Savings thread | Open PR",
      ].join("\n"),
      candidates,
      {
        topic: "auth",
        lens: "pm_overview",
        modelLabel: "claude-haiku-5-5",
        generatedAt: "2026-12-07T19:00:00.000Z",
        durationMs: 120,
        totalThreadsScanned: 2,
      },
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.healthSignal).toBe("stalled");
    expect(parsed!.executiveSummary).toBe("Fix **auth** regression before **Friday** cutoff");
    expect(parsed!.decisionsNeeded.map((d) => d.question)).toEqual(["Ship __v2__ behind a flag"]);
  });
});
