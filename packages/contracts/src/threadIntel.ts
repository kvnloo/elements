/**
 * Fork: Elements Thread Intelligence contracts — LLM-assisted semantic thread finder
 * (`threadIntel.askSearch`) and Product Manager / Diamonds-in-the-Rough topic synthesis
 * (`threadIntel.topicInsights`).
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

export const THREAD_INTEL_QUERY_MAX_LENGTH = 500;
export const THREAD_INTEL_TOPIC_MAX_LENGTH = 300;
export const THREAD_INTEL_ASK_MAX_LIMIT = 20;

export const ThreadIntelThreadStatus = Schema.Literals([
  "active",
  "working",
  "snoozed",
  "settled",
  "archived",
]);
export type ThreadIntelThreadStatus = typeof ThreadIntelThreadStatus.Type;

export const ThreadIntelSearchMode = Schema.Literals(["llm", "fuzzy_fallback"]);
export type ThreadIntelSearchMode = typeof ThreadIntelSearchMode.Type;

export const ThreadIntelLens = Schema.Literals([
  "pm_overview",
  "diamonds",
  "consolidate",
  "reprioritize",
]);
export type ThreadIntelLens = typeof ThreadIntelLens.Type;

export const ThreadIntelHealthSignal = Schema.Literals([
  "on_track",
  "fragmented",
  "stalled",
  "ready_to_consolidate",
]);
export type ThreadIntelHealthSignal = typeof ThreadIntelHealthSignal.Type;

export const ThreadIntelThreadRelevance = Schema.Literals(["core", "supporting", "tangential"]);
export type ThreadIntelThreadRelevance = typeof ThreadIntelThreadRelevance.Type;

export const ThreadIntelWorkState = Schema.Literals([
  "shipping",
  "in_progress",
  "blocked",
  "stalled",
  "idea_only",
  "done_or_duplicate",
]);
export type ThreadIntelWorkState = typeof ThreadIntelWorkState.Type;

export const ThreadIntelRecommendedAction = Schema.Literals([
  "keep_active",
  "pin_now",
  "consolidate",
  "settle",
  "snooze",
  "revisit_diamond",
]);
export type ThreadIntelRecommendedAction = typeof ThreadIntelRecommendedAction.Type;

export const ThreadIntelDiamondState = Schema.Literals([
  "unbuilt_idea",
  "half_built",
  "stalled",
  "drifted",
  "ready_to_wire",
]);
export type ThreadIntelDiamondState = typeof ThreadIntelDiamondState.Type;

export const ThreadIntelEffort = Schema.Literals(["low", "medium", "high"]);
export type ThreadIntelEffort = typeof ThreadIntelEffort.Type;

export const ThreadIntelPriorityTier = Schema.Literals(["P0", "P1", "P2", "drop"]);
export type ThreadIntelPriorityTier = typeof ThreadIntelPriorityTier.Type;

export const ThreadIntelAskSearchInput = Schema.Struct({
  query: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(THREAD_INTEL_QUERY_MAX_LENGTH),
  ),
  projectIds: Schema.optional(Schema.Array(ProjectId)),
  includeSettled: Schema.optional(Schema.Boolean),
  includeArchived: Schema.optional(Schema.Boolean),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: THREAD_INTEL_ASK_MAX_LIMIT })),
  ),
  modelSelection: Schema.optional(ModelSelection),
});
export type ThreadIntelAskSearchInput = typeof ThreadIntelAskSearchInput.Type;

export const ThreadIntelAskSearchMatch = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  projectTitle: Schema.String,
  status: ThreadIntelThreadStatus,
  pinned: Schema.Boolean,
  updatedAt: IsoDateTime,
  /** Confidence from 0 to 1. */
  confidence: Schema.Finite,
  /** Concise explanation of why this thread matches what the user described. */
  why: Schema.String,
  snippet: Schema.NullOr(Schema.String),
  messageId: Schema.NullOr(MessageId),
  linkedPrCount: NonNegativeInt,
});
export type ThreadIntelAskSearchMatch = typeof ThreadIntelAskSearchMatch.Type;

export const ThreadIntelAskSearchResult = Schema.Struct({
  query: Schema.String,
  mode: ThreadIntelSearchMode,
  modelLabel: Schema.NullOr(Schema.String),
  answerSummary: Schema.String,
  matches: ForwardCompatibleArray(ThreadIntelAskSearchMatch),
  /** Suggested topic phrase for 1-click transition to Topic PM Insights. */
  suggestedTopic: Schema.NullOr(Schema.String),
  totalThreadsScanned: NonNegativeInt,
  fallbackReason: Schema.NullOr(Schema.String),
  durationMs: NonNegativeInt,
});
export type ThreadIntelAskSearchResult = typeof ThreadIntelAskSearchResult.Type;

export const ThreadIntelTopicInsightsInput = Schema.Struct({
  topic: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(THREAD_INTEL_TOPIC_MAX_LENGTH),
  ),
  projectIds: Schema.optional(Schema.Array(ProjectId)),
  /** Context manipulation: explicitly force-include these threads in the PM cluster. */
  includeThreadIds: Schema.optional(Schema.Array(ThreadId)),
  /** Context manipulation: exclude noisy/irrelevant threads and re-synthesize. */
  excludeThreadIds: Schema.optional(Schema.Array(ThreadId)),
  includeSettled: Schema.optional(Schema.Boolean),
  includeArchived: Schema.optional(Schema.Boolean),
  lens: Schema.optional(ThreadIntelLens),
  modelSelection: Schema.optional(ModelSelection),
});
export type ThreadIntelTopicInsightsInput = typeof ThreadIntelTopicInsightsInput.Type;

export const ThreadIntelTopicThread = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  title: Schema.String,
  projectTitle: Schema.String,
  status: ThreadIntelThreadStatus,
  pinned: Schema.Boolean,
  updatedAt: IsoDateTime,
  branch: Schema.NullOr(Schema.String),
  openPrCount: NonNegativeInt,
  mergedPrCount: NonNegativeInt,
  relevance: ThreadIntelThreadRelevance,
  workState: ThreadIntelWorkState,
  oneLineTakeaway: Schema.String,
  recommendedAction: ThreadIntelRecommendedAction,
  recommendedReason: Schema.String,
});
export type ThreadIntelTopicThread = typeof ThreadIntelTopicThread.Type;

export const ThreadIntelDiamond = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  summary: Schema.String,
  /** Leverage / impact score from 1 to 10. */
  leverageScore: Schema.Finite,
  effort: ThreadIntelEffort,
  state: ThreadIntelDiamondState,
  evidenceQuote: Schema.String,
  sourceThreadIds: ForwardCompatibleArray(ThreadId).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Ready-to-launch execution prompt pre-seeded with provenance. */
  suggestedPrompt: Schema.String,
});
export type ThreadIntelDiamond = typeof ThreadIntelDiamond.Type;

export const ThreadIntelConsolidation = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  rationale: Schema.String,
  threadIds: ForwardCompatibleArray(ThreadId).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  keepThreadId: Schema.NullOr(ThreadId),
  settleThreadIds: ForwardCompatibleArray(ThreadId).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  consolidatedPrompt: Schema.String,
});
export type ThreadIntelConsolidation = typeof ThreadIntelConsolidation.Type;

export const ThreadIntelPriority = Schema.Struct({
  rank: NonNegativeInt,
  tier: ThreadIntelPriorityTier,
  title: Schema.String,
  whyNow: Schema.String,
  nextStep: Schema.String,
  threadIds: ForwardCompatibleArray(ThreadId).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  suggestedPrompt: Schema.String,
});
export type ThreadIntelPriority = typeof ThreadIntelPriority.Type;

export const ThreadIntelDecision = Schema.Struct({
  question: Schema.String,
  options: ForwardCompatibleArray(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  threadIds: ForwardCompatibleArray(ThreadId).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type ThreadIntelDecision = typeof ThreadIntelDecision.Type;

export const ThreadIntelTopicInsightsResult = Schema.Struct({
  topic: Schema.String,
  lens: ThreadIntelLens,
  mode: ThreadIntelSearchMode,
  modelLabel: Schema.NullOr(Schema.String),
  generatedAt: IsoDateTime,
  durationMs: NonNegativeInt,
  totalThreadsScanned: NonNegativeInt,
  executiveSummary: Schema.String,
  healthSignal: ThreadIntelHealthSignal,
  threads: ForwardCompatibleArray(ThreadIntelTopicThread),
  diamonds: ForwardCompatibleArray(ThreadIntelDiamond),
  consolidations: ForwardCompatibleArray(ThreadIntelConsolidation),
  priorities: ForwardCompatibleArray(ThreadIntelPriority),
  decisionsNeeded: ForwardCompatibleArray(ThreadIntelDecision),
  /** Ready-to-paste or 1-click launch consolidation brief for the active thread context. */
  masterBriefPrompt: Schema.String,
  fallbackReason: Schema.NullOr(Schema.String),
});
export type ThreadIntelTopicInsightsResult = typeof ThreadIntelTopicInsightsResult.Type;

export class ThreadIntelError extends Schema.TaggedError<ThreadIntelError>()("ThreadIntelError", {
  message: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {}
