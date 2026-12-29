// oxlint-disable effecttsgo/node-builtin-import -- reads Hermes Kanban paths and spawns local hermes kanban CLI synchronously.
/**
 * Bridges human T3 threads into Hermes Kanban (`ask:t3:<threadId>`, `--assignee t3`), runs the
 * 0ms B3 shallow-exit + contract-closeout checks, and bounces reviewer FAILs back into the thread.
 * Inert when no local Hermes Kanban store or enabled Hermes instance exists, or bridge is off.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isDelegatedAppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { isActiveRun } from "../orchestration-v2/CommandPolicy.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { resolveEnabledHermesInstance } from "./hermesCronState.ts";
import {
  appendAskIntakeJournalRow,
  ASK_KEY_PREFIX,
  ASK_REPEAT_AFTER_MS,
  askFingerprint,
  buildAskContract,
  classifyHumanMessage,
  detectShallowExit,
  extractAskQuoteFromBody,
  extractDropTargetCardId,
  findOpenDuplicateAskCard,
  findUnverifiedContractItems,
  formatAskCardTitle,
  hasDirectiveSignal,
  hasLocalHermesKanbanStore,
  hasMissingDoneChecks,
  HERMES_KANBAN_T3_ASSIGNEE,
  isHumanSurfaceUserMessage,
  isTerminalKanbanStatus,
  isTrackableAsk,
  kanbanIdempotencyKeyForThread,
  MAX_REVIEW_BOUNCES_PER_CARD,
  parseAskContractQuoteSha,
  priorityForAsk,
  quoteBlock,
  readAskReviewReceiptResult,
  readHermesKanbanCardByIdResult,
  readHermesKanbanCardByKeyResult,
  readHermesKanbanCardsByPrefixResult,
  readHermesKanbanCommentsResult,
  readLatestChangesRequestedEventResult,
  readReviewRequestedEventsResult,
  renderAskCardBody,
  resolveAskReviewScriptPath,
  resolveAsksIntakeStateDir,
  resolveHermesKanbanBinary,
  resolveHermesKanbanHome,
  sanitizeHermesKanbanEnv,
  sha256Hex,
  stripT3InlineCitations,
  threadIdFromAskKey,
  validateAskReviewScript,
  type HermesAskClause,
  type HermesAskReviewReceipt,
  type HermesChangesRequestedEvent,
  type HermesKanbanCardRow,
  type HermesReviewIdentityFields,
  type HermesReviewRequestedEvent,
} from "./hermesKanbanState.ts";

const STATE_FILENAME = "hermes-kanban-bridge.json";
const CLI_TIMEOUT = Duration.seconds(30);
const CLI_RETRY_DELAY = Duration.millis(250);
const STREAM_RESTART_DELAY = Duration.seconds(5);
const REVIEW_SWEEP_INTERVAL = Duration.seconds(15);
const SAME_REVIEW_ROUND_WINDOW_S = 120;
const MAX_HISTORY_IDS = 50;
const MAX_RECEIPT_IDS = 80;
const MAX_PENDING_BOUNCE_ATTEMPTS = 5;
const SHALLOW_BOUNCE_PREFIX = "hermes-kanban:shallow-bounce:";
const CLOSEOUT_BOUNCE_PREFIX = "hermes-kanban:closeout:";
const REVIEW_FAIL_BOUNCE_PREFIX = "hermes-kanban:review-fail:";

const PendingBridgeBounce = Schema.Struct({
  kind: Schema.Literals(["shallow", "closeout"]),
  commandId: Schema.String,
  baseCommandId: Schema.optional(Schema.String),
  retryAttempt: Schema.optional(Schema.Finite),
  attempts: Schema.optional(Schema.Finite),
  messageId: Schema.String,
  text: Schema.String,
  runId: Schema.String,
  userMessageId: Schema.optional(Schema.String),
  cardId: Schema.optional(Schema.String),
  board: Schema.optional(Schema.String),
});
type PendingBridgeBounce = typeof PendingBridgeBounce.Type;

const ReviewDispatchRetryState = Schema.Struct({
  retryAttempt: Schema.Finite,
  attempts: Schema.Finite,
  baseCommandId: Schema.optional(Schema.String),
  exhausted: Schema.optional(Schema.Boolean),
  ambiguousFinal: Schema.optional(Schema.Boolean),
  originRunId: Schema.optional(Schema.String),
  escalationReason: Schema.optional(Schema.String),
});
type ReviewDispatchRetryState = typeof ReviewDispatchRetryState.Type;

const SubmittedOriginState = Schema.Struct({
  runId: Schema.String,
  submissionEventId: Schema.Finite,
});
type SubmittedOriginState = typeof SubmittedOriginState.Type;

const ThreadBridgeRecord = Schema.Struct({
  cardId: Schema.String,
  board: Schema.String,
  idempotencyKey: Schema.String,
  lastAskText: Schema.String,
  lastAskAtMs: Schema.Finite,
  ingestedMessageIds: Schema.Array(Schema.String),
  processedRunIds: Schema.optional(Schema.Array(Schema.String)),
  shallowBouncedMessageIds: Schema.Array(Schema.String),
  closeoutBouncedCardIds: Schema.optional(Schema.Array(Schema.String)),
  pendingBounces: Schema.optional(Schema.Array(PendingBridgeBounce)),
  droppedCardIds: Schema.optional(Schema.Array(Schema.String)),
  escalatedCardIds: Schema.optional(Schema.Array(Schema.String)),
  deliveredReviewReceipts: Schema.Array(Schema.String),
  reviewSubmissionByKey: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
  reviewRetryByKey: Schema.optional(Schema.Record(Schema.String, ReviewDispatchRetryState)),
  reviewWatermarkByCard: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
  lastSubmittedOriginByCard: Schema.optional(Schema.Record(Schema.String, SubmittedOriginState)),
  reviewBounceCount: Schema.Finite,
  reviewBounceCountByCard: Schema.optional(Schema.Record(Schema.String, Schema.Finite)),
});
type ThreadBridgeRecord = typeof ThreadBridgeRecord.Type;

const PersistedBridgeState = Schema.Struct({
  version: Schema.Literals([1, 2]),
  threads: Schema.Record(Schema.String, ThreadBridgeRecord),
});
type PersistedBridgeState = typeof PersistedBridgeState.Type;

const decodeBridgeState = Schema.decodeUnknownEffect(Schema.fromJsonString(PersistedBridgeState));
const encodeBridgeState = Schema.encodeEffect(Schema.fromJsonString(PersistedBridgeState));

class HermesKanbanCliError extends Schema.TaggedError<
  HermesKanbanCliError,
  { readonly brand: unique symbol }
>()("HermesKanbanCliError", {
  detail: Schema.String,
}) {}

const EMPTY_STATE: PersistedBridgeState = { version: 2, threads: {} };

function isBusyRun(run: OrchestrationV2Run): boolean {
  return isActiveRun(run) || run.status === "queued";
}

function cardScopeKey(board: string, cardId: string): string {
  return `${encodeURIComponent(board)}:${encodeURIComponent(cardId)}`;
}

function isCardOwnedByThread(
  card: HermesKanbanCardRow,
  threadId: string,
  options?: {
    readonly expectedBoard?: string;
    readonly requireT3Assignee?: boolean;
  },
): boolean {
  if (options?.expectedBoard !== undefined && card.board !== options.expectedBoard) return false;
  if (options?.requireT3Assignee !== false && card.assignee !== HERMES_KANBAN_T3_ASSIGNEE) {
    return false;
  }
  return threadIdFromAskKey(card.idempotencyKey) === threadId;
}

function hasCardScopedEntry(
  list: ReadonlyArray<string> | undefined,
  recordBoard: string,
  board: string,
  cardId: string,
): boolean {
  if (!list || list.length === 0) return false;
  if (list.includes(cardScopeKey(board, cardId))) return true;
  return (board === recordBoard || board === "default") && list.includes(cardId);
}

function sealDeliveredReviewKeysForCard(
  deliveredReceipts: ReadonlyArray<string>,
  recordBoard: string,
  board: string,
  cardId: string,
): ReadonlyArray<string> {
  const encBoard = encodeURIComponent(board);
  const encCard = encodeURIComponent(cardId);
  const v2ReceiptPrefix = `receipt:v2:${encBoard}:${encCard}:`;
  const v2EventPrefix = `event:v2:${encBoard}:${encCard}:`;
  const matchLegacy = board === recordBoard || board === "default";
  const legacyReceiptPrefix = `receipt:${cardId}:`;
  const legacyEventPrefix = `event:${cardId}:`;
  let next = deliveredReceipts;
  for (const key of deliveredReceipts) {
    const matchesV2 = key.startsWith(v2ReceiptPrefix) || key.startsWith(v2EventPrefix);
    const matchesLegacy =
      matchLegacy &&
      !key.startsWith("receipt:v2:") &&
      !key.startsWith("event:v2:") &&
      (key.startsWith(legacyReceiptPrefix) || key.startsWith(legacyEventPrefix));
    if (!matchesV2 && !matchesLegacy) continue;
    next = appendBounded(next, `paired:${key}`, MAX_RECEIPT_IDS);
  }
  return next;
}

function pruneReviewSubmissionMap(
  map: Readonly<Record<string, number>>,
  deliveredReceipts: ReadonlyArray<string>,
): Record<string, number> {
  const retained = new Set(deliveredReceipts);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(map)) {
    if (retained.has(key)) out[key] = value;
  }
  return out;
}

function submissionIdForEvent(
  events: ReadonlyArray<HermesReviewRequestedEvent>,
  event: HermesChangesRequestedEvent,
): number {
  if (event.submissionId !== null) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const candidate = events[i]!;
      if (candidate.eventId < event.eventId && candidate.submissionId === event.submissionId) {
        return candidate.eventId;
      }
    }
  }
  if (event.runId !== null) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const candidate = events[i]!;
      if (candidate.eventId < event.eventId && candidate.runId === event.runId) {
        return candidate.eventId;
      }
    }
  }
  let latest = 0;
  for (const candidate of events) {
    if (candidate.eventId >= event.eventId) break;
    if (
      event.submissionId !== null &&
      candidate.submissionId !== null &&
      event.submissionId !== candidate.submissionId
    ) {
      continue;
    }
    if (event.runId !== null && candidate.runId !== null && event.runId !== candidate.runId) {
      continue;
    }
    latest = candidate.eventId;
  }
  return latest;
}

function submissionIdForReceipt(
  events: ReadonlyArray<HermesReviewRequestedEvent>,
  receipt: HermesAskReviewReceipt,
): number {
  if (receipt.submissionId !== null) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]!.submissionId === receipt.submissionId) {
        return events[i]!.eventId;
      }
    }
  }
  if (receipt.runId !== null) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]!.runId === receipt.runId) {
        return events[i]!.eventId;
      }
    }
  }
  let latest = 0;
  for (const candidate of events) {
    if (candidate.createdAt > receipt.at) break;
    if (
      receipt.submissionId !== null &&
      candidate.submissionId !== null &&
      receipt.submissionId !== candidate.submissionId
    ) {
      continue;
    }
    if (receipt.runId !== null && candidate.runId !== null && receipt.runId !== candidate.runId) {
      continue;
    }
    latest = candidate.eventId;
  }
  return latest;
}

function reviewIdentitiesCompatible(
  left: HermesReviewIdentityFields,
  right: HermesReviewIdentityFields,
): boolean {
  if (
    left.submissionId !== null &&
    right.submissionId !== null &&
    left.submissionId !== right.submissionId
  ) {
    return false;
  }
  if (left.runId !== null && right.runId !== null && left.runId !== right.runId) {
    return false;
  }
  if (
    left.reviewRunId !== null &&
    right.reviewRunId !== null &&
    left.reviewRunId !== right.reviewRunId
  ) {
    return false;
  }
  return true;
}

function reviewIdentitiesShareAuthoritativeMatch(
  left: HermesReviewIdentityFields,
  right: HermesReviewIdentityFields,
): boolean {
  return (
    (left.submissionId !== null && left.submissionId === right.submissionId) ||
    (left.runId !== null && left.runId === right.runId) ||
    (left.reviewRunId !== null && left.reviewRunId === right.reviewRunId)
  );
}

function formatReviewFailBulletLines(problems: ReadonlyArray<string>): string {
  return problems.length > 0
    ? problems.map((problem) => `- ${problem}`).join("\n")
    : "- Reviewer recorded failure without itemized problem strings; inspect the card comments.";
}

function doesProjectedMessageMatchReceipt(
  message: OrchestrationV2ConversationMessage,
  cardId: string,
  reviewer: string,
  problems: ReadonlyArray<string>,
): boolean {
  const header = `[Hermes Kanban review FAIL: ${cardId} by ${reviewer}]`;
  const itemsBlock = `Independent verification failed on these contract items:\n${formatReviewFailBulletLines(problems)}`;
  return message.text.includes(header) && message.text.includes(itemsBlock);
}

function computeReceiptContentHashV2(receipt: HermesAskReviewReceipt): string {
  return sha256Hex(
    [
      receipt.board,
      receipt.card,
      String(receipt.at),
      receipt.body_sha,
      receipt.submissionId ?? "",
      receipt.runId ?? "",
      receipt.reviewRunId ?? "",
      receipt.reviewer,
      receipt.owner ?? "",
      String(receipt.problems.length),
      ...receipt.problems,
    ]
      .map((part) => `${part.length}:${part}`)
      .join("|"),
  ).slice(0, 16);
}

function computeLegacyReceiptIdentity(receipt: HermesAskReviewReceipt): {
  readonly hashC: string;
  readonly keyC: string;
  readonly keyB: string | null;
  readonly keyA: string;
  readonly msgIdC: string;
  readonly msgIdTimestamp: string;
} {
  const legacyRunId = receipt.runId ?? receipt.submissionId ?? receipt.reviewRunId;
  const hashC = sha256Hex(
    [
      receipt.card,
      String(receipt.at),
      receipt.body_sha,
      legacyRunId ?? "",
      receipt.reviewer,
      String(receipt.problems.length),
      ...receipt.problems,
    ]
      .map((part) => `${part.length}:${part}`)
      .join("|"),
  ).slice(0, 16);
  const keyA = `receipt:${receipt.card}:${receipt.at}:${receipt.body_sha}`;
  const keyB =
    legacyRunId !== null
      ? `receipt:${receipt.card}:${receipt.at}:${receipt.body_sha}:${legacyRunId}`
      : null;
  const keyC = `receipt:${receipt.card}:${receipt.at}:${hashC}`;
  return {
    hashC,
    keyC,
    keyB,
    keyA,
    msgIdC: `${REVIEW_FAIL_BOUNCE_PREFIX}${receipt.card}:r-${receipt.at}-${hashC}`,
    msgIdTimestamp: `${REVIEW_FAIL_BOUNCE_PREFIX}${receipt.card}:r-${receipt.at}`,
  };
}

function migrateLegacyDeliveredKey(
  deliveredReceipts: ReadonlyArray<string>,
  reviewSubmissionByKey: Record<string, number>,
  legacyKey: string,
  canonicalKey: string,
): ReadonlyArray<string> {
  const legacyPairedKey = `paired:${legacyKey}`;
  const canonicalPairedKey = `paired:${canonicalKey}`;
  const hadPaired = deliveredReceipts.includes(legacyPairedKey);
  let next: ReadonlyArray<string> = deliveredReceipts.filter(
    (k) => k !== legacyKey && k !== legacyPairedKey,
  );
  next = appendBounded(next, canonicalKey, MAX_RECEIPT_IDS);
  if (hadPaired) {
    next = appendBounded(next, canonicalPairedKey, MAX_RECEIPT_IDS);
  }
  if (reviewSubmissionByKey[legacyKey] !== undefined) {
    if (reviewSubmissionByKey[canonicalKey] === undefined) {
      reviewSubmissionByKey[canonicalKey] = reviewSubmissionByKey[legacyKey]!;
    }
    delete reviewSubmissionByKey[legacyKey];
  }
  return next;
}

type DispatchOutcome =
  | { readonly kind: "delivered" }
  | { readonly kind: "permanent_reject"; readonly error: unknown }
  | {
      readonly kind: "confirmed_reject";
      readonly previouslyRejected: boolean;
      readonly error: unknown;
    }
  | { readonly kind: "ambiguous"; readonly error: unknown };

function classifyOrchestratorDispatchError(
  error: Orchestrator.OrchestratorV2Error,
): DispatchOutcome {
  switch (error._tag) {
    case "OrchestratorSubagentThreadReadOnlyError":
    case "OrchestratorThreadMovedError":
    case "OrchestratorCommandIdConflictError":
      return { kind: "permanent_reject", error };
    case "OrchestratorCommandPreviouslyRejectedError":
      return { kind: "confirmed_reject", previouslyRejected: true, error };
    case "OrchestratorCommandRejectedError":
    case "OrchestratorProviderSelectionBusyError":
    case "OrchestratorSteerBlockedByQuestionError":
    case "OrchestratorThreadAboveModeLimitError":
    case "OrchestratorRuntimeModeAboveCeilingError":
    case "OrchestratorThreadAlreadyExistsError":
      return { kind: "confirmed_reject", previouslyRejected: false, error };
    case "OrchestratorDispatchError":
    case "OrchestratorProjectionError":
    case "OrchestratorDomainEventStreamError":
    case "OrchestratorProviderAdapterError":
      return { kind: "ambiguous", error };
  }
}

function commandIdForRetry(baseCommandId: string, retryAttempt: number): string {
  return retryAttempt <= 0 ? baseCommandId : `${baseCommandId}:r${retryAttempt}`;
}

function appendPendingBounce(
  list: ReadonlyArray<PendingBridgeBounce>,
  bounce: PendingBridgeBounce,
): ReadonlyArray<PendingBridgeBounce> {
  if (list.some((item) => item.messageId === bounce.messageId)) return list;
  const next = [...list, bounce];
  return next.length <= MAX_HISTORY_IDS ? next : next.slice(next.length - MAX_HISTORY_IDS);
}

function replacePendingBounce(
  list: ReadonlyArray<PendingBridgeBounce>,
  bounce: PendingBridgeBounce,
): ReadonlyArray<PendingBridgeBounce> {
  let replaced = false;
  const next = list.map((item) => {
    if (item.messageId !== bounce.messageId) return item;
    replaced = true;
    return bounce;
  });
  return replaced ? next : appendPendingBounce(list, bounce);
}

function removePendingBounce(
  list: ReadonlyArray<PendingBridgeBounce>,
  messageId: string,
): ReadonlyArray<PendingBridgeBounce> {
  return list.filter((item) => item.messageId !== messageId);
}

function markBounceDelivered(
  record: ThreadBridgeRecord,
  bounce: PendingBridgeBounce,
): ThreadBridgeRecord {
  const remaining = removePendingBounce(record.pendingBounces ?? [], bounce.messageId);
  return {
    ...record,
    pendingBounces: remaining,
    processedRunIds: appendBounded(record.processedRunIds ?? [], bounce.runId, MAX_HISTORY_IDS),
    shallowBouncedMessageIds:
      bounce.kind === "shallow" && bounce.userMessageId
        ? appendBounded(record.shallowBouncedMessageIds, bounce.userMessageId, MAX_HISTORY_IDS)
        : record.shallowBouncedMessageIds,
    closeoutBouncedCardIds:
      bounce.kind === "closeout" && bounce.cardId
        ? appendBounded(
            record.closeoutBouncedCardIds ?? [],
            cardScopeKey(bounce.board ?? record.board, bounce.cardId),
            MAX_HISTORY_IDS,
          )
        : (record.closeoutBouncedCardIds ?? []),
  };
}

function switchRecordCardBounceState(
  existing: ThreadBridgeRecord | undefined,
  nextBoard: string,
  nextCardId: string,
): {
  readonly reviewBounceCount: number;
  readonly reviewBounceCountByCard: Record<string, number>;
} {
  const byCard: Record<string, number> = { ...existing?.reviewBounceCountByCard };
  if (existing && existing.cardId) {
    const existingScope = cardScopeKey(existing.board, existing.cardId);
    if (typeof byCard[existingScope] !== "number") {
      byCard[existingScope] = bounceCountForCard(existing, existing.board, existing.cardId, byCard);
    }
  }
  if (!nextCardId) {
    return { reviewBounceCount: 0, reviewBounceCountByCard: byCard };
  }
  const nextScope = cardScopeKey(nextBoard, nextCardId);
  let nextCount = 0;
  if (typeof byCard[nextScope] === "number") {
    nextCount = byCard[nextScope]!;
  } else if (
    existing &&
    (nextBoard === existing.board || nextBoard === "default") &&
    typeof byCard[nextCardId] === "number"
  ) {
    nextCount = byCard[nextCardId]!;
  } else if (existing && existing.cardId === nextCardId && existing.board === nextBoard) {
    nextCount = existing.reviewBounceCount;
  }
  return { reviewBounceCount: nextCount, reviewBounceCountByCard: byCard };
}

function mergeThreadBridgeRecord(
  existing: ThreadBridgeRecord | undefined,
  next: {
    readonly cardId: string;
    readonly board: string;
    readonly idempotencyKey: string;
    readonly lastAskText: string;
    readonly lastAskAtMs: number;
    readonly ingestedMessageId?: string;
  },
): ThreadBridgeRecord {
  const ingestedMessageIds = next.ingestedMessageId
    ? appendBounded(existing?.ingestedMessageIds ?? [], next.ingestedMessageId, MAX_HISTORY_IDS)
    : (existing?.ingestedMessageIds ?? []);
  const { reviewBounceCount, reviewBounceCountByCard } = switchRecordCardBounceState(
    existing,
    next.board,
    next.cardId,
  );
  return {
    ...existing,
    cardId: next.cardId,
    board: next.board,
    idempotencyKey: next.idempotencyKey,
    lastAskText: next.lastAskText,
    lastAskAtMs: next.lastAskAtMs,
    ingestedMessageIds,
    processedRunIds: existing?.processedRunIds ?? [],
    shallowBouncedMessageIds: existing?.shallowBouncedMessageIds ?? [],
    closeoutBouncedCardIds: existing?.closeoutBouncedCardIds ?? [],
    pendingBounces: existing?.pendingBounces ?? [],
    droppedCardIds: existing?.droppedCardIds ?? [],
    escalatedCardIds: existing?.escalatedCardIds ?? [],
    deliveredReviewReceipts: existing?.deliveredReviewReceipts ?? [],
    reviewSubmissionByKey: existing?.reviewSubmissionByKey ?? {},
    reviewRetryByKey: existing?.reviewRetryByKey ?? {},
    reviewWatermarkByCard: existing?.reviewWatermarkByCard ?? {},
    lastSubmittedOriginByCard: existing?.lastSubmittedOriginByCard ?? {},
    reviewBounceCount,
    reviewBounceCountByCard,
  };
}

function appendBounded(
  list: ReadonlyArray<string>,
  value: string,
  max: number,
): ReadonlyArray<string> {
  if (list.includes(value)) return list;
  const next = [...list, value];
  return next.length <= max ? next : next.slice(next.length - max);
}

interface CreatedCardResult {
  readonly id: string;
  readonly reused: boolean;
}

function extractCreatedCardResult(parsed: unknown): CreatedCardResult | null {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  const id = rec["id"];
  if (typeof id !== "string" || id.trim() === "") return null;
  return { id: id.trim(), reused: rec["reused"] === true };
}

function parseCreatedCardResult(stdout: string): CreatedCardResult | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    const res = extractCreatedCardResult(JSON.parse(trimmed));
    if (res) return res;
  } catch {
    // Fall through if leading log/banner lines preceded the JSON object.
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const res = extractCreatedCardResult(JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)));
      if (res) return res;
    } catch {
      // Fall through to line scan.
    }
  }
  const lines = trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const res = extractCreatedCardResult(JSON.parse(lines[i]!));
      if (res) return res;
    } catch {
      continue;
    }
  }
  return null;
}

function summarizeRunWorkForComment(
  run: OrchestrationV2Run,
  runItems: ReadonlyArray<OrchestrationV2TurnItem>,
): string {
  const editedFiles = new Set<string>();
  let commandCount = 0;
  let failedCommands = 0;
  for (const item of runItems) {
    if (item.type === "file_change") {
      editedFiles.add(item.fileName);
    } else if (item.type === "checkpoint") {
      for (const file of item.files) {
        editedFiles.add(file.path);
      }
    } else if (item.type === "command_execution") {
      commandCount += 1;
      if (
        (item.exitCode !== undefined && item.exitCode !== 0) ||
        item.outputIndicatesFailure === true
      ) {
        failedCommands += 1;
      }
    }
  }
  const fileList = [...editedFiles].slice(0, 12);
  const filesSummary =
    fileList.length > 0
      ? `edited ${editedFiles.size} file(s): ${fileList.join(", ")}`
      : "0 file_change items recorded";
  return `T3 run ${run.id} completed (${filesSummary}; ${commandCount} shell command(s), ${failedCommands} non-zero). Awaiting clause-by-clause ITEM <n> DONE verification and ask_review.py submit.`;
}

function recordFromBoardCard(card: HermesKanbanCardRow, threadId: string): ThreadBridgeRecord {
  return mergeThreadBridgeRecord(undefined, {
    cardId: card.id,
    board: card.board,
    idempotencyKey: card.idempotencyKey ?? kanbanIdempotencyKeyForThread(threadId),
    lastAskText: extractAskQuoteFromBody(card.body) ?? card.title,
    lastAskAtMs: (card.createdAt ?? 0) * 1000,
  });
}

function bounceCountForCard(
  record: ThreadBridgeRecord,
  board: string,
  cardId: string,
  bounceMapOverride?: Readonly<Record<string, number>>,
): number {
  const map = bounceMapOverride ?? record.reviewBounceCountByCard;
  const scoped = map?.[cardScopeKey(board, cardId)];
  if (typeof scoped === "number") return scoped;
  if (board === record.board || board === "default") {
    const legacy = map?.[cardId];
    if (typeof legacy === "number") return legacy;
  }
  return record.cardId === cardId && record.board === board ? record.reviewBounceCount : 0;
}

interface HermesKanbanServiceShape {
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  readonly syncReviews: Effect.Effect<void>;
  readonly handleEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
}

export class HermesKanbanService extends Context.Service<
  HermesKanbanService,
  HermesKanbanServiceShape
>()("t3/hermes/HermesKanbanService") {}

interface BridgeRuntime {
  readonly binary: string;
  readonly kanbanHome: string;
  readonly intakeStateDir: string;
  readonly askReviewScript: string | null;
  readonly shallowBounceEnabled: boolean;
  readonly closeoutBounceEnabled: boolean;
  readonly env: NodeJS.ProcessEnv;
}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const statePath = path.join(config.stateDir, STATE_FILENAME);
  const stateRef = yield* Ref.make<PersistedBridgeState>(EMPTY_STATE);
  const mutex = yield* Semaphore.make(1);
  let tempSeq = 0;

  const rawBridgeState = yield* fs.readFileString(statePath).pipe(Effect.orElseSucceed(() => ""));
  if (rawBridgeState.trim()) {
    const decodedBridgeState = yield* decodeBridgeState(rawBridgeState).pipe(Effect.option);
    if (Option.isSome(decodedBridgeState)) yield* Ref.set(stateRef, decodedBridgeState.value);
  }

  const persistState = Effect.fn("HermesKanbanService.persistState")(function* (
    next: PersistedBridgeState,
  ) {
    const normalized: PersistedBridgeState = { version: 2, threads: next.threads };
    yield* Ref.set(stateRef, normalized);
    yield* encodeBridgeState(normalized).pipe(
      Effect.flatMap((contents) =>
        writeFileStringAtomically({
          filePath: statePath,
          contents,
        }),
      ),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to persist Hermes Kanban bridge state", { cause }),
      ),
    );
  });

  const resolveRuntime = Effect.gen(function* (): Effect.fn.Return<BridgeRuntime | null> {
    const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
    const instance = settings === null ? null : resolveEnabledHermesInstance(settings);
    const mergedEnv = yield* mergeProviderInstanceEnvironment(instance?.environment);
    if ((mergedEnv["T3_HERMES_KANBAN_BRIDGE"] ?? "").trim().toLowerCase() === "off") {
      return null;
    }
    const kanbanHome = resolveHermesKanbanHome(mergedEnv);
    if (instance === null && !hasLocalHermesKanbanStore(kanbanHome)) {
      return null;
    }
    const binary = resolveHermesKanbanBinary(instance?.settings.binaryPath, mergedEnv);
    const intakeStateDir = resolveAsksIntakeStateDir(mergedEnv);
    const askReviewScript = resolveAskReviewScriptPath(mergedEnv);
    const shallowBounceEnabled =
      (mergedEnv["T3_HERMES_KANBAN_SHALLOW_BOUNCE"] ?? "").trim().toLowerCase() !== "off";
    const closeoutBounceEnabled =
      (mergedEnv["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"] ?? "").trim().toLowerCase() !== "off";
    return {
      binary,
      kanbanHome,
      intakeStateDir,
      askReviewScript,
      shallowBounceEnabled,
      closeoutBounceEnabled,
      env: sanitizeHermesKanbanEnv(mergedEnv, kanbanHome, intakeStateDir),
    };
  });

  const runCommand = Effect.fn("HermesKanbanService.runCommand")(function* (
    binary: string,
    args: ReadonlyArray<string>,
    env: NodeJS.ProcessEnv,
  ) {
    const spawnCommand = yield* resolveSpawnCommand(binary, [...args], { env });
    const result = yield* spawnAndCollect(
      binary,
      ChildProcess.make(spawnCommand.command, spawnCommand.args, {
        env,
        shell: spawnCommand.shell,
      }),
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.timeout(CLI_TIMEOUT),
    );
    if (result.code !== 0) {
      return yield* new HermesKanbanCliError({
        detail: `${binary} ${args[0] ?? ""} exited ${result.code}: ${(result.stderr || result.stdout).trim().slice(-300)}`,
      });
    }
    return result.stdout;
  });

  const runKanbanCli = (runtime: BridgeRuntime, args: ReadonlyArray<string>) =>
    runCommand(runtime.binary, ["kanban", ...args], runtime.env).pipe(
      Effect.retry({
        times: 1,
        schedule: Schedule.spaced(CLI_RETRY_DELAY),
        while: (err) => err._tag === "HermesKanbanCliError",
      }),
    );

  const withTempBodyFile = <A, E>(body: string, use: (filePath: string) => Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        tempSeq += 1;
        const tmpFile = NodePath.join(
          NodeOS.tmpdir(),
          `t3-kanban-body-${process.pid}-${nowMs}-${tempSeq}.md`,
        );
        NodeFS.writeFileSync(tmpFile, body, "utf8");
        return tmpFile;
      }),
      use,
      (tmpFile) =>
        Effect.sync(() => {
          try {
            NodeFS.unlinkSync(tmpFile);
          } catch {
            // Best-effort temp cleanup.
          }
        }),
    );

  const findLiveOpenCardsForThread = (
    kanbanHome: string,
    threadId: string,
    existing: ThreadBridgeRecord | undefined,
  ):
    | {
        readonly ok: true;
        readonly record: ThreadBridgeRecord | undefined;
        readonly cards: ReadonlyArray<HermesKanbanCardRow>;
      }
    | { readonly ok: false; readonly error: string } => {
    const cardsByScope = new Map<string, HermesKanbanCardRow>();
    const prefix = kanbanIdempotencyKeyForThread(threadId);
    const prefixResult = readHermesKanbanCardsByPrefixResult(kanbanHome, prefix);
    if (!prefixResult.ok) {
      return { ok: false, error: prefixResult.error };
    }
    for (const candidate of prefixResult.cards) {
      if (
        !isTerminalKanbanStatus(candidate.status) &&
        isCardOwnedByThread(candidate, threadId, {
          requireT3Assignee: candidate.status !== "review",
        })
      ) {
        cardsByScope.set(cardScopeKey(candidate.board, candidate.id), candidate);
      }
    }
    const existingScope = existing?.cardId
      ? cardScopeKey(existing.board, existing.cardId)
      : undefined;
    if (existing?.cardId && existingScope && !cardsByScope.has(existingScope)) {
      const byId = readHermesKanbanCardByIdResult(kanbanHome, existing.cardId, existing.board);
      if (!byId.ok) {
        return { ok: false, error: byId.error };
      }
      if (
        byId.card !== null &&
        !isTerminalKanbanStatus(byId.card.status) &&
        isCardOwnedByThread(byId.card, threadId, {
          expectedBoard: existing.board,
          requireT3Assignee: byId.card.status !== "review",
        })
      ) {
        cardsByScope.set(cardScopeKey(byId.card.board, byId.card.id), byId.card);
      }
    }
    const cards = [...cardsByScope.values()].sort(
      (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    );
    const newest = cards[0];
    if (!newest) {
      return { ok: true, record: existing, cards: [] };
    }
    if (!existing) {
      return { ok: true, record: recordFromBoardCard(newest, threadId), cards };
    }
    const keepExistingCard = existingScope !== undefined && cardsByScope.has(existingScope);
    if (keepExistingCard) {
      return { ok: true, record: existing, cards };
    }
    const { reviewBounceCount, reviewBounceCountByCard } = switchRecordCardBounceState(
      existing,
      newest.board,
      newest.id,
    );
    const nextRecord: ThreadBridgeRecord = {
      ...existing,
      cardId: newest.id,
      board: newest.board,
      idempotencyKey: newest.idempotencyKey ?? prefix,
      reviewBounceCount,
      reviewBounceCountByCard,
    };
    return { ok: true, record: nextRecord, cards };
  };

  const ensureDefaultDoneChecks = Effect.fn("HermesKanbanService.ensureDefaultDoneChecks")(
    function* (
      runtime: BridgeRuntime,
      card: HermesKanbanCardRow,
      quote: string,
      meta: {
        readonly threadId: string;
        readonly messageId: string;
        readonly platform: string;
        readonly key: string;
        readonly tsMs: number;
        readonly followupTo?: string;
      },
    ) {
      if (isTerminalKanbanStatus(card.status)) return;
      const expectedSha = sha256Hex(quote);
      const currentSha = parseAskContractQuoteSha(card.body);
      if (currentSha !== expectedSha || !hasMissingDoneChecks(card.body)) {
        return;
      }
      const bodyWithChecks = renderAskCardBody(quote, meta, buildAskContract(quote, card.id));
      yield* runKanbanCli(runtime, [
        "--board",
        card.board,
        "edit",
        "--body",
        bodyWithChecks,
        card.id,
      ]).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("Failed to write default ask done-checks on T3 Kanban card", {
            cardId: card.id,
            threadId: meta.threadId,
            cause,
          }),
        ),
      );
    },
  );

  const createNewAskCardForMessage = Effect.fn("HermesKanbanService.createNewAskCardForMessage")(
    function* (
      runtime: BridgeRuntime,
      state: PersistedBridgeState,
      existing: ThreadBridgeRecord | undefined,
      message: OrchestrationV2ConversationMessage,
      text: string,
      kind: string,
      why: string,
      trackableWhy: string,
      followupTo: { readonly cardId: string; readonly board: string } | null,
    ) {
      const nowMs = yield* Clock.currentTimeMillis;
      const nowSec = Math.floor(nowMs / 1000);
      const textSha = sha256Hex(text);

      // Same-thread 7-day dedup (never hijacks another thread's card or another profile's card).
      const dupCard = findOpenDuplicateAskCard(runtime.kanbanHome, message.threadId, text, nowSec);
      if (dupCard !== null) {
        yield* runKanbanCli(runtime, [
          "--board",
          dupCard.board,
          "comment",
          "--author",
          "ask-intake",
          "--",
          dupCard.id,
          `Kevin sent these same words again (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}); no new card.\n\n${quoteBlock(text)}`,
        ]);
        appendAskIntakeJournalRow(
          runtime.intakeStateDir,
          {
            profile: HERMES_KANBAN_T3_ASSIGNEE,
            session_id: message.threadId,
            platform: message.creationSource,
            message_id: message.id,
            chars: text.length,
            text_sha: textSha,
            key: dupCard.idempotencyKey ?? kanbanIdempotencyKeyForThread(message.threadId),
            kind,
            why: `${why}; same words as open ask card ${dupCard.id}`,
            outcome: "comment",
            card: dupCard.id,
            board: dupCard.board,
          },
          nowSec,
        );
        yield* persistState({
          ...state,
          threads: {
            ...state.threads,
            [message.threadId]: mergeThreadBridgeRecord(existing, {
              cardId: dupCard.id,
              board: dupCard.board,
              idempotencyKey:
                dupCard.idempotencyKey ?? kanbanIdempotencyKeyForThread(message.threadId),
              lastAskText: text,
              lastAskAtMs: nowMs,
              ingestedMessageId: message.id,
            }),
          },
        });
        return;
      }

      // First card on a thread uses `ask:t3:<threadId>` when free; any subsequent card (or collision
      // after state-file loss against a different/done card) uses a unique cycle key derived from message.id.
      let idempotencyKey =
        existing !== undefined || followupTo !== null
          ? kanbanIdempotencyKeyForThread(message.threadId, message.id)
          : kanbanIdempotencyKeyForThread(message.threadId);
      const preExisting = readHermesKanbanCardByKeyResult(runtime.kanbanHome, idempotencyKey);
      if (!preExisting.ok) {
        yield* Effect.logWarning(
          "Hermes Kanban DB read error before create; skipping to prevent duplicate card",
          { threadId: message.threadId, error: preExisting.error },
        );
        return;
      }
      if (preExisting.card !== null) {
        const existingSha = parseAskContractQuoteSha(preExisting.card.body);
        if (existingSha === textSha) {
          // Exact idempotent replay of this message (whether open or already done): never overwrite quote.
          yield* persistState({
            ...state,
            threads: {
              ...state.threads,
              [message.threadId]: mergeThreadBridgeRecord(
                existing ?? recordFromBoardCard(preExisting.card, message.threadId),
                {
                  cardId: preExisting.card.id,
                  board: preExisting.card.board,
                  idempotencyKey,
                  lastAskText:
                    existing?.lastAskText ??
                    extractAskQuoteFromBody(preExisting.card.body) ??
                    preExisting.card.title,
                  lastAskAtMs: existing?.lastAskAtMs ?? (preExisting.card.createdAt ?? 0) * 1000,
                  ingestedMessageId: message.id,
                },
              ),
            },
          });
          return;
        }
        // Key collided with an older/done card for a different ask (e.g., lost state file): mint fresh key.
        idempotencyKey = kanbanIdempotencyKeyForThread(message.threadId, `${message.id}-${nowMs}`);
      }

      const meta = {
        threadId: message.threadId,
        messageId: message.id,
        platform: message.creationSource,
        key: idempotencyKey,
        tsMs: nowMs,
        ...(followupTo ? { followupTo: `${followupTo.board}/${followupTo.cardId}` } : {}),
      };
      const initialBody = renderAskCardBody(text, meta, buildAskContract(text));
      // Intentionally omit `--workspace worktree:...` / `--branch`: T3 owns its own worktree
      // lifecycle and Hermes `_cleanup_workspace` would remove a bound worktree on complete/archive.
      const createArgs: string[] = [
        "--board",
        "default",
        "create",
        "--idempotency-key",
        idempotencyKey,
        "--priority",
        String(priorityForAsk(text)),
        "--assignee",
        HERMES_KANBAN_T3_ASSIGNEE,
        "--created-by",
        `ask-intake:${HERMES_KANBAN_T3_ASSIGNEE}`,
      ];

      const created = yield* withTempBodyFile(initialBody, (tmpPath) =>
        runKanbanCli(runtime, [
          ...createArgs,
          "--body-file",
          tmpPath,
          "--json",
          "--",
          formatAskCardTitle(text),
        ]).pipe(Effect.map(parseCreatedCardResult)),
      );
      if (created === null) return;

      const cardId = created.id;
      const liveAfterCreateRes = readHermesKanbanCardByIdResult(
        runtime.kanbanHome,
        cardId,
        "default",
      );
      const liveAfterCreate = liveAfterCreateRes.ok ? liveAfterCreateRes.card : null;
      // Real `hermes kanban create --json` never emits `reused: true`; detect reuse from actual SQLite state.
      const actuallyReused =
        created.reused ||
        (liveAfterCreate !== null &&
          (isTerminalKanbanStatus(liveAfterCreate.status) ||
            (parseAskContractQuoteSha(liveAfterCreate.body) !== null &&
              parseAskContractQuoteSha(liveAfterCreate.body) !== textSha)));

      if (actuallyReused) {
        if (liveAfterCreate === null || !isTerminalKanbanStatus(liveAfterCreate.status)) {
          yield* runKanbanCli(runtime, [
            "--board",
            liveAfterCreate?.board ?? "default",
            "comment",
            "--author",
            "kevin",
            "--",
            cardId,
            `Kevin follow-up (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
          ]);
        }
      } else if (liveAfterCreate !== null) {
        yield* ensureDefaultDoneChecks(runtime, liveAfterCreate, text, meta);
      }

      if (!actuallyReused && followupTo !== null) {
        yield* runKanbanCli(runtime, [
          "--board",
          followupTo.board,
          "comment",
          "--author",
          "ask-intake",
          "--",
          followupTo.cardId,
          `Kevin's follow-up (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}) carries its own request, so it is a new ask card default/${cardId}:\n\n${quoteBlock(text)}`,
        ]).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Failed to post follow-up card pointer on prior ask card", {
              priorCardId: followupTo.cardId,
              newCardId: cardId,
              cause,
            }),
          ),
        );
      }

      appendAskIntakeJournalRow(
        runtime.intakeStateDir,
        {
          profile: HERMES_KANBAN_T3_ASSIGNEE,
          session_id: message.threadId,
          platform: message.creationSource,
          message_id: message.id,
          chars: text.length,
          text_sha: textSha,
          key: idempotencyKey,
          kind,
          why: `${why}; ${trackableWhy}`,
          outcome: actuallyReused ? "comment" : "card",
          card: cardId,
          board: "default",
          owner: HERMES_KANBAN_T3_ASSIGNEE,
          priority: priorityForAsk(text),
          ...(followupTo ? { followup_to: `${followupTo.board}/${followupTo.cardId}` } : {}),
        },
        nowSec,
      );

      yield* persistState({
        ...state,
        threads: {
          ...state.threads,
          [message.threadId]: mergeThreadBridgeRecord(existing, {
            cardId,
            board: "default",
            idempotencyKey,
            lastAskText: text,
            lastAskAtMs: nowMs,
            ingestedMessageId: message.id,
          }),
        },
      });
    },
  );

  const handleUserMessage = (message: OrchestrationV2ConversationMessage) =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (!isHumanSurfaceUserMessage(message)) return;
        const text = stripT3InlineCitations(message.text);
        if (!text) return;

        const runtime = yield* resolveRuntime;
        if (runtime === null) return;

        const state = yield* Ref.get(stateRef);
        const existing = state.threads[message.threadId];
        if (existing?.ingestedMessageIds.includes(message.id)) return;

        const thread = yield* projections
          .findThread(message.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (
          thread === null ||
          thread.deletedAt !== null ||
          thread.archivedAt !== null ||
          thread.hermesRun != null ||
          isDelegatedAppThread(thread)
        ) {
          return;
        }

        const { kind, why } = classifyHumanMessage(text);
        if (kind === "relay" || kind === "chat") return;

        const openLookup = findLiveOpenCardsForThread(
          runtime.kanbanHome,
          message.threadId,
          existing,
        );
        if (!openLookup.ok) {
          yield* Effect.logWarning(
            "Hermes Kanban DB read error during intake; skipping to avoid duplicate card",
            { threadId: message.threadId, error: openLookup.error },
          );
          return;
        }

        if (openLookup.cards.length > 0) {
          if (kind === "question") return;
          const activeCard = openLookup.cards[0]!;
          const active = openLookup.record ?? recordFromBoardCard(activeCard, message.threadId);
          const nowMs = yield* Clock.currentTimeMillis;
          const nowSec = Math.floor(nowMs / 1000);
          const textSha = sha256Hex(text);
          const fp = askFingerprint(text);
          const repeatedCard =
            fp !== ""
              ? openLookup.cards.find((candidate) => {
                  const candidateQuote = extractAskQuoteFromBody(candidate.body) ?? candidate.title;
                  const createdMs = (candidate.createdAt ?? 0) * 1000;
                  const refMs =
                    candidate.id === active.cardId && active.lastAskAtMs > 0
                      ? active.lastAskAtMs
                      : createdMs;
                  return (
                    askFingerprint(candidateQuote) === fp && nowMs - refMs > ASK_REPEAT_AFTER_MS
                  );
                })
              : undefined;

          if (kind === "drop") {
            const explicitTargetId = extractDropTargetCardId(text);
            const dropTarget =
              explicitTargetId !== null
                ? openLookup.cards.find((candidate) => candidate.id === explicitTargetId)
                : activeCard;
            if (!dropTarget) {
              // Kevin named a specific card ID that does not belong to this thread's open cards: do NOT archive activeCard.
              return;
            }
            yield* runKanbanCli(runtime, [
              "--board",
              dropTarget.board,
              "comment",
              "--author",
              "kevin",
              "--",
              dropTarget.id,
              `Kevin: drop it (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
            ]);
            appendAskIntakeJournalRow(
              runtime.intakeStateDir,
              {
                profile: HERMES_KANBAN_T3_ASSIGNEE,
                session_id: message.threadId,
                platform: message.creationSource,
                message_id: message.id,
                chars: text.length,
                text_sha: textSha,
                key: dropTarget.idempotencyKey ?? active.idempotencyKey,
                kind,
                why,
                outcome: "drop",
                card: dropTarget.id,
                board: dropTarget.board,
              },
              nowSec,
            );
            // Journal row with outcome="drop" unlocks ask_core.may_close; archive the card so a fresh ask starts cleanly.
            yield* runKanbanCli(runtime, [
              "--board",
              dropTarget.board,
              "archive",
              dropTarget.id,
            ]).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to archive dropped T3 ask card", {
                  cardId: dropTarget.id,
                  threadId: message.threadId,
                  cause,
                }),
              ),
            );
            yield* persistState({
              ...state,
              threads: {
                ...state.threads,
                [message.threadId]: {
                  ...active,
                  droppedCardIds: appendBounded(
                    active.droppedCardIds ?? [],
                    cardScopeKey(dropTarget.board, dropTarget.id),
                    MAX_HISTORY_IDS,
                  ),
                  ingestedMessageIds: appendBounded(
                    active.ingestedMessageIds,
                    message.id,
                    MAX_HISTORY_IDS,
                  ),
                },
              },
            });
            return;
          }

          if (repeatedCard !== undefined) {
            yield* runKanbanCli(runtime, [
              "--board",
              repeatedCard.board,
              "comment",
              "--author",
              "ask-intake",
              "--",
              repeatedCard.id,
              `Kevin repeated this verbatim (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}). Priority raised to 9.\n\n${quoteBlock(text)}`,
            ]);
            yield* runKanbanCli(runtime, [
              "--board",
              repeatedCard.board,
              "edit",
              "--priority",
              "9",
              repeatedCard.id,
            ]);
            appendAskIntakeJournalRow(
              runtime.intakeStateDir,
              {
                profile: HERMES_KANBAN_T3_ASSIGNEE,
                session_id: message.threadId,
                platform: message.creationSource,
                message_id: message.id,
                chars: text.length,
                text_sha: textSha,
                key: repeatedCard.idempotencyKey ?? active.idempotencyKey,
                kind: "ask",
                why: "verbatim repeat in T3 thread",
                outcome: "repeat",
                card: repeatedCard.id,
                board: repeatedCard.board,
                priority: 9,
              },
              nowSec,
            );
            yield* persistState({
              ...state,
              threads: {
                ...state.threads,
                [message.threadId]: {
                  ...active,
                  ingestedMessageIds: appendBounded(
                    active.ingestedMessageIds,
                    message.id,
                    MAX_HISTORY_IDS,
                  ),
                },
              },
            });
            return;
          }

          // Mirror ask_core.py: a follow-up message carrying its own trackable request gets its own
          // linked ask card so follow-up work can never close silently when the earlier card passes.
          if (kind === "ask") {
            const trackableDecision = isTrackableAsk(text);
            if (trackableDecision.trackable) {
              yield* createNewAskCardForMessage(
                runtime,
                state,
                active,
                message,
                text,
                kind,
                why,
                trackableDecision.why,
                { cardId: activeCard.id, board: activeCard.board },
              );
              return;
            }
          }

          const label = kind === "context" ? "Kevin pasted (context)" : "Kevin follow-up";
          yield* runKanbanCli(runtime, [
            "--board",
            activeCard.board,
            "comment",
            "--author",
            "kevin",
            "--",
            activeCard.id,
            `${label} (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
          ]);
          appendAskIntakeJournalRow(
            runtime.intakeStateDir,
            {
              profile: HERMES_KANBAN_T3_ASSIGNEE,
              session_id: message.threadId,
              platform: message.creationSource,
              message_id: message.id,
              chars: text.length,
              text_sha: textSha,
              key: activeCard.idempotencyKey ?? active.idempotencyKey,
              kind,
              why,
              outcome: "comment",
              card: activeCard.id,
              board: activeCard.board,
            },
            nowSec,
          );
          yield* persistState({
            ...state,
            threads: {
              ...state.threads,
              [message.threadId]: {
                ...active,
                ingestedMessageIds: appendBounded(
                  active.ingestedMessageIds,
                  message.id,
                  MAX_HISTORY_IDS,
                ),
              },
            },
          });
          return;
        }

        // Mirror ask_core.py:1592: a standalone directive follow-up with no open card becomes a new ask.
        const effectiveKind =
          kind === "followup" && hasDirectiveSignal(text) && isTrackableAsk(text).trackable
            ? "ask"
            : kind;
        if (effectiveKind !== "ask") return;
        const trackableDecision = isTrackableAsk(text);
        if (!trackableDecision.trackable) return;

        yield* createNewAskCardForMessage(
          runtime,
          state,
          existing,
          message,
          text,
          effectiveKind,
          why,
          trackableDecision.why,
          null,
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Hermes Kanban message intake failed; turn continues", {
            threadId: message.threadId,
            messageId: message.id,
            cause,
          }),
        ),
      ),
    );

  const submitCardForIndependentReview = Effect.fn(
    "HermesKanbanService.submitCardForIndependentReview",
  )(function* (runtime: BridgeRuntime, card: HermesKanbanCardRow, summary: string) {
    const scriptCheck = validateAskReviewScript(runtime.askReviewScript);
    if (!scriptCheck.ok || !runtime.askReviewScript) {
      yield* Effect.logError(
        "Refusing to submit T3 Kanban ask card: ask_review.py is missing or predates T3 external-harness ownership (never bypassing audit_contract with raw request-review)",
        { cardId: card.id, reason: scriptCheck.reason },
      );
      return false;
    }
    return yield* runCommand(
      "python3",
      [runtime.askReviewScript, "submit", card.id, "--summary", summary],
      runtime.env,
    ).pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to auto-submit T3 Kanban ask card for review", {
          cardId: card.id,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );
  });

  const handleRunCompleted = (run: OrchestrationV2Run) =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (run.status !== "completed") return;
        const runtime = yield* resolveRuntime;
        if (runtime === null) return;

        const loaded = yield* projections
          .getThreadRecords(run.threadId, ["messages", "runs", "turnItems", "runtimeRequests"])
          .pipe(Effect.orElseSucceed(() => null));
        if (loaded === null) return;

        const { thread, messages, runs, turnItems, runtimeRequests } = loaded;
        if (
          thread.deletedAt !== null ||
          thread.archivedAt !== null ||
          thread.settledOverride === "settled" ||
          thread.hermesRun != null ||
          isDelegatedAppThread(thread)
        ) {
          return;
        }

        const userMessage = messages.find((m) => m.id === run.userMessageId);
        const isHuman = userMessage !== undefined && isHumanSurfaceUserMessage(userMessage);
        const isShallowBounce = run.userMessageId.startsWith(SHALLOW_BOUNCE_PREFIX);
        const isCloseoutBounce = run.userMessageId.startsWith(CLOSEOUT_BOUNCE_PREFIX);
        const isReviewFailBounce = run.userMessageId.startsWith(REVIEW_FAIL_BOUNCE_PREFIX);
        if (!isHuman && !isShallowBounce && !isCloseoutBounce && !isReviewFailBounce) return;

        const hasQueuedRuns = runs.some(
          (candidate) => candidate.id !== run.id && isBusyRun(candidate),
        );
        const hasPendingRuntimeRequest = runtimeRequests.some((req) => req.status === "pending");
        if (hasQueuedRuns || hasPendingRuntimeRequest) return;

        const runItems = turnItems.filter((item) => item.runId === run.id);
        const itemAssistantText = runItems
          .filter((item) => item.type === "assistant_message")
          .map((item) => item.text)
          .join("\n")
          .trim();
        const assistantText =
          itemAssistantText ||
          messages
            .filter((m) => m.role === "assistant" && m.runId === run.id)
            .map((m) => m.text)
            .join("\n")
            .trim();

        const state = yield* Ref.get(stateRef);
        const record = state.threads[run.threadId];
        if ((record?.processedRunIds ?? []).includes(run.id)) return;

        const hasPendingShallowForMessage = (record?.pendingBounces ?? []).some(
          (bounce) => bounce.kind === "shallow" && bounce.userMessageId === run.userMessageId,
        );

        // 1. Shallow-exit auto-bounce (human messages only, max 1 per userMessageId).
        if (
          isHuman &&
          runtime.shallowBounceEnabled &&
          !(record?.shallowBouncedMessageIds.includes(run.userMessageId) ?? false) &&
          !hasPendingShallowForMessage
        ) {
          const decision = detectShallowExit({
            userText: userMessage.text,
            assistantText,
            turnItems: runItems,
            hasPendingRuntimeRequest,
            hasQueuedRuns,
          });
          if (decision.triggered) {
            const openLookup = findLiveOpenCardsForThread(runtime.kanbanHome, run.threadId, record);
            const openCard = openLookup.ok ? openLookup.cards[0] : undefined;
            const activeCardId = openLookup.ok ? (openCard?.id ?? "") : (record?.cardId ?? "");
            const activeCardBoard = openLookup.ok ? openCard?.board : record?.board;
            const cardNote = activeCardId ? ` (Hermes Kanban card ${activeCardId})` : "";
            const submitHint = activeCardId
              ? ` Record \`ITEM <n> DONE: <evidence>\` comments on ${activeCardId} and submit with \`python3 ${runtime.askReviewScript ?? "/Users/kvn/workspace/repos/home/tools/ask_review.py"} submit ${activeCardId}\`.`
              : "";
            const bounceText = [
              `[Hermes Kanban shallow-exit check${cardNote}]`,
              `The previous run ended with 0 file edits (${decision.reason}) on an explicit change request.`,
              `Execute the requested change directly and verify against the real artifact instead of pausing or summarizing.${submitHint} Stop only for a genuine owner gate (destructive delete, public post, spend, or live shared-service restart).`,
            ].join("\n");

            const nowMs = yield* Clock.currentTimeMillis;
            const shallowBaseCommandId = `${SHALLOW_BOUNCE_PREFIX}${run.threadId}:${run.id}`;
            const pendingBounce: PendingBridgeBounce = {
              kind: "shallow",
              commandId: shallowBaseCommandId,
              baseCommandId: shallowBaseCommandId,
              retryAttempt: 0,
              attempts: 0,
              messageId: shallowBaseCommandId,
              text: bounceText,
              runId: run.id,
              userMessageId: run.userMessageId,
              ...(activeCardId
                ? {
                    cardId: activeCardId,
                    ...(activeCardBoard ? { board: activeCardBoard } : {}),
                  }
                : {}),
            };
            const baseRecord: ThreadBridgeRecord =
              record ??
              mergeThreadBridgeRecord(undefined, {
                cardId: activeCardId,
                board: openCard?.board ?? "default",
                idempotencyKey:
                  openCard?.idempotencyKey ?? kanbanIdempotencyKeyForThread(run.threadId),
                lastAskText: stripT3InlineCitations(userMessage.text),
                lastAskAtMs: nowMs,
                ingestedMessageId: run.userMessageId,
              });
            const queuedRecord: ThreadBridgeRecord = {
              ...baseRecord,
              pendingBounces: appendPendingBounce(baseRecord.pendingBounces ?? [], pendingBounce),
            };
            yield* persistState({
              ...state,
              threads: {
                ...state.threads,
                [run.threadId]: queuedRecord,
              },
            });

            const outcome = yield* dispatchBounceMessage(run.threadId, {
              commandId: pendingBounce.commandId,
              messageId: pendingBounce.messageId,
              text: pendingBounce.text,
            });
            yield* applyInitialPendingOutcome(
              state,
              run.threadId,
              queuedRecord,
              pendingBounce,
              outcome,
            );
            return;
          }
        }

        // 2. Contract closeout / auto-submit loop across ALL open `ready` ask:t3 cards for this thread.
        if (
          isHuman &&
          ((record?.shallowBouncedMessageIds.includes(run.userMessageId) ?? false) ||
            hasPendingShallowForMessage)
        ) {
          return;
        }
        if (isHuman) {
          const hKind = classifyHumanMessage(userMessage.text).kind;
          if (hKind !== "ask" && !(hKind === "followup" && hasDirectiveSignal(userMessage.text))) {
            return;
          }
        }
        const openLookup = findLiveOpenCardsForThread(runtime.kanbanHome, run.threadId, record);
        if (!openLookup.ok || openLookup.cards.length === 0) return;

        const baseRecord =
          openLookup.record ?? recordFromBoardCard(openLookup.cards[0]!, run.threadId);
        let deliveredReviewReceipts = baseRecord.deliveredReviewReceipts;
        let reviewSubmissionByKey: Readonly<Record<string, number>> =
          baseRecord.reviewSubmissionByKey ?? {};
        const reviewWatermarkByCard: Record<string, number> = {
          ...baseRecord.reviewWatermarkByCard,
        };
        const lastSubmittedOriginByCard: Record<string, SubmittedOriginState> = {
          ...baseRecord.lastSubmittedOriginByCard,
        };
        let anySubmitted = false;
        const readyCards = openLookup.cards.filter(
          (candidate) =>
            candidate.status === "ready" &&
            candidate.assignee === HERMES_KANBAN_T3_ASSIGNEE &&
            !hasCardScopedEntry(
              baseRecord.droppedCardIds,
              baseRecord.board,
              candidate.board,
              candidate.id,
            ),
        );
        if (readyCards.length === 0) return;

        let unverifiedTarget: {
          readonly card: HermesKanbanCardRow;
          readonly total: number;
          readonly unverifiedItems: ReadonlyArray<HermesAskClause>;
        } | null = null;

        for (const candidate of readyCards) {
          let liveCard = candidate;
          if (hasMissingDoneChecks(liveCard.body)) {
            const quote = extractAskQuoteFromBody(liveCard.body);
            if (quote) {
              const nowMs = yield* Clock.currentTimeMillis;
              yield* ensureDefaultDoneChecks(runtime, liveCard, quote, {
                threadId: run.threadId,
                messageId: run.userMessageId,
                platform: "web",
                key: liveCard.idempotencyKey ?? baseRecord.idempotencyKey,
                tsMs: (liveCard.createdAt ?? Math.floor(nowMs / 1000)) * 1000,
              });
              const refreshed = readHermesKanbanCardByIdResult(
                runtime.kanbanHome,
                liveCard.id,
                liveCard.board,
              );
              if (refreshed.ok && refreshed.card !== null) liveCard = refreshed.card;
            }
          }

          const commentsRes = readHermesKanbanCommentsResult(
            runtime.kanbanHome,
            liveCard.board,
            liveCard.id,
          );
          if (!commentsRes.ok) continue;
          const { total, unverifiedItems } = findUnverifiedContractItems(
            liveCard.body,
            commentsRes.comments,
            HERMES_KANBAN_T3_ASSIGNEE,
          );
          if (total === 0) continue;

          if (unverifiedItems.length === 0) {
            // After a reviewer FAIL bounce, only auto-resubmit when the run actually made edits or ran commands.
            const hasReworkActivity = runItems.some(
              (item) =>
                (item.type === "file_change" && item.status === "completed") ||
                (item.type === "checkpoint" &&
                  (item.files.length > 0 || (item.filesTotal?.count ?? 0) > 0)) ||
                item.type === "command_execution",
            );
            if (isReviewFailBounce && !hasReworkActivity) continue;
            const submitted = yield* submitCardForIndependentReview(
              runtime,
              liveCard,
              `all ${total} contract items verified in T3 run ${run.id}`,
            );
            if (submitted) {
              const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
              appendAskIntakeJournalRow(
                runtime.intakeStateDir,
                {
                  profile: HERMES_KANBAN_T3_ASSIGNEE,
                  session_id: run.threadId,
                  key: liveCard.idempotencyKey ?? baseRecord.idempotencyKey,
                  outcome: "auto-submit",
                  card: liveCard.id,
                  board: liveCard.board,
                  run_id: run.id,
                },
                nowSec,
              );
              deliveredReviewReceipts = sealDeliveredReviewKeysForCard(
                deliveredReviewReceipts,
                baseRecord.board,
                liveCard.board,
                liveCard.id,
              );
              reviewSubmissionByKey = pruneReviewSubmissionMap(
                reviewSubmissionByKey,
                deliveredReviewReceipts,
              );
              const submittedReqRes = readReviewRequestedEventsResult(
                runtime.kanbanHome,
                liveCard.board,
                liveCard.id,
              );
              const submittedEventId = submittedReqRes.ok
                ? (submittedReqRes.events.at(-1)?.eventId ?? 0)
                : 0;
              const submittedScope = cardScopeKey(liveCard.board, liveCard.id);
              lastSubmittedOriginByCard[submittedScope] = {
                runId: run.id,
                submissionEventId: submittedEventId,
              };
              if (submittedEventId > 0) {
                reviewWatermarkByCard[submittedScope] = Math.max(
                  reviewWatermarkByCard[submittedScope] ?? 0,
                  submittedEventId,
                );
              }
              anySubmitted = true;
            }
            continue;
          }

          const hasPendingCloseoutForCard = (baseRecord.pendingBounces ?? []).some(
            (bounce) =>
              bounce.kind === "closeout" &&
              bounce.cardId === liveCard.id &&
              (bounce.board === undefined || bounce.board === liveCard.board),
          );
          if (
            unverifiedTarget === null &&
            !hasCardScopedEntry(
              baseRecord.closeoutBouncedCardIds,
              baseRecord.board,
              liveCard.board,
              liveCard.id,
            ) &&
            !hasPendingCloseoutForCard
          ) {
            unverifiedTarget = { card: liveCard, total, unverifiedItems };
          }
        }

        const activeRecord = anySubmitted
          ? {
              ...baseRecord,
              deliveredReviewReceipts,
              reviewSubmissionByKey,
              reviewWatermarkByCard,
              lastSubmittedOriginByCard,
            }
          : baseRecord;

        if (unverifiedTarget === null || !runtime.closeoutBounceEnabled) {
          if (anySubmitted) {
            yield* persistState({
              ...state,
              threads: {
                ...state.threads,
                [run.threadId]: {
                  ...activeRecord,
                  processedRunIds: appendBounded(
                    activeRecord.processedRunIds ?? [],
                    run.id,
                    MAX_HISTORY_IDS,
                  ),
                },
              },
            });
          }
          return;
        }

        const { card: liveCard, total, unverifiedItems } = unverifiedTarget;

        // Post a factual run-work comment (never forging ITEM <n> DONE lines!) and bounce once with verbatim clauses.
        yield* runKanbanCli(runtime, [
          "--board",
          liveCard.board,
          "comment",
          "--author",
          "t3-bridge",
          "--",
          liveCard.id,
          summarizeRunWorkForComment(run, runItems),
        ]).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Failed to post T3 run summary comment on ask card", {
              cardId: liveCard.id,
              cause,
            }),
          ),
        );

        const clauseLines = unverifiedItems
          .map((item: HermesAskClause) => `${item.n}. "${item.quote}"`)
          .join("\n");
        const reviewScript =
          runtime.askReviewScript ?? "/Users/kvn/workspace/repos/home/tools/ask_review.py";
        const closeoutText = [
          `[Hermes Kanban contract closeout: ${liveCard.id}]`,
          `Active ask card ${liveCard.id} is still open (ready) with ${unverifiedItems.length}/${total} unverified verbatim clause(s):`,
          clauseLines,
          "",
          "Verify every clause against the real artifact/live target (do not rubber-stamp). For each completed clause, record concrete evidence (`hermes kanban comment --author t3 " +
            `${liveCard.id} "ITEM <n> DONE: <sha/path/url>"\`) or set an executable shell check (\`python3 ${reviewScript} set-check ${liveCard.id} <n> "<cmd>"\`), then submit for independent review:`,
          `\`python3 ${reviewScript} submit ${liveCard.id}\``,
          "If any clause is genuinely blocked on Kevin, stop and state the exact blocker.",
        ].join("\n");

        const closeoutBaseCommandId =
          liveCard.board === "default"
            ? `${CLOSEOUT_BOUNCE_PREFIX}${run.threadId}:${liveCard.id}`
            : `${CLOSEOUT_BOUNCE_PREFIX}${run.threadId}:${encodeURIComponent(liveCard.board)}:${encodeURIComponent(liveCard.id)}`;
        const pendingCloseout: PendingBridgeBounce = {
          kind: "closeout",
          commandId: closeoutBaseCommandId,
          baseCommandId: closeoutBaseCommandId,
          retryAttempt: 0,
          attempts: 0,
          messageId: closeoutBaseCommandId,
          text: closeoutText,
          runId: run.id,
          cardId: liveCard.id,
          board: liveCard.board,
        };
        const queuedRecord: ThreadBridgeRecord = {
          ...activeRecord,
          pendingBounces: appendPendingBounce(activeRecord.pendingBounces ?? [], pendingCloseout),
        };
        yield* persistState({
          ...state,
          threads: {
            ...state.threads,
            [run.threadId]: queuedRecord,
          },
        });

        const outcome = yield* dispatchBounceMessage(run.threadId, {
          commandId: pendingCloseout.commandId,
          messageId: pendingCloseout.messageId,
          text: pendingCloseout.text,
        });
        yield* applyInitialPendingOutcome(
          state,
          run.threadId,
          queuedRecord,
          pendingCloseout,
          outcome,
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Hermes Kanban run-completion check failed", {
            threadId: run.threadId,
            runId: run.id,
            cause,
          }),
        ),
      ),
    );

  const escalateStuckCard = Effect.fn("HermesKanbanService.escalateStuckCard")(function* (
    runtime: BridgeRuntime,
    card: HermesKanbanCardRow,
    threadId: string,
    reason: string,
  ) {
    const blocked = yield* runKanbanCli(runtime, [
      "--board",
      card.board,
      "block",
      "--kind",
      "needs_input",
      card.id,
      `[t3-kanban-escalation] ${reason}`,
    ]).pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to block/escalate stuck T3 ask card", {
          cardId: card.id,
          threadId,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );
    if (!blocked) return false;
    const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    appendAskIntakeJournalRow(
      runtime.intakeStateDir,
      {
        profile: HERMES_KANBAN_T3_ASSIGNEE,
        session_id: threadId,
        key: card.idempotencyKey ?? kanbanIdempotencyKeyForThread(threadId),
        outcome: "escalated",
        card: card.id,
        board: card.board,
        why: reason,
      },
      nowSec,
    );
    return true;
  });

  const dispatchBounceMessage = Effect.fn("HermesKanbanService.dispatchBounceMessage")(function* (
    threadId: ThreadId,
    input: {
      readonly commandId: string;
      readonly messageId: string;
      readonly text: string;
    },
  ) {
    return yield* orchestrator
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(input.commandId),
        messageId: MessageId.make(input.messageId),
        threadId,
        text: input.text,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(
        Effect.as<DispatchOutcome>({ kind: "delivered" }),
        Effect.catch((error) => Effect.succeed(classifyOrchestratorDispatchError(error))),
        Effect.catchCause((cause) =>
          Effect.succeed<DispatchOutcome>({ kind: "ambiguous", error: cause }),
        ),
      );
  });

  const applyInitialPendingOutcome = Effect.fn("HermesKanbanService.applyInitialPendingOutcome")(
    function* (
      state: PersistedBridgeState,
      threadId: ThreadId,
      queuedRecord: ThreadBridgeRecord,
      pending: PendingBridgeBounce,
      outcome: DispatchOutcome,
    ) {
      if (outcome.kind === "delivered") {
        yield* persistState({
          ...state,
          threads: {
            ...state.threads,
            [threadId]: markBounceDelivered(queuedRecord, pending),
          },
        });
        return;
      }
      if (outcome.kind === "permanent_reject") {
        yield* Effect.logWarning("Dropping permanently rejected Hermes Kanban bounce dispatch", {
          threadId,
          kind: pending.kind,
          commandId: pending.commandId,
          error: outcome.error,
        });
        yield* persistState({
          ...state,
          threads: {
            ...state.threads,
            [threadId]: {
              ...queuedRecord,
              pendingBounces: removePendingBounce(
                queuedRecord.pendingBounces ?? [],
                pending.messageId,
              ),
            },
          },
        });
        return;
      }
      const baseCommandId = pending.baseCommandId ?? pending.commandId;
      const nextRetryAttempt =
        outcome.kind === "confirmed_reject"
          ? (pending.retryAttempt ?? 0) + 1
          : (pending.retryAttempt ?? 0);
      const updatedPending: PendingBridgeBounce = {
        ...pending,
        baseCommandId,
        retryAttempt: nextRetryAttempt,
        commandId: commandIdForRetry(baseCommandId, nextRetryAttempt),
        attempts: (pending.attempts ?? 0) + 1,
      };
      yield* Effect.logWarning("Hermes Kanban bounce dispatch failed; queued for bounded retry", {
        threadId,
        kind: pending.kind,
        outcome: outcome.kind,
        commandId: updatedPending.commandId,
        attempts: updatedPending.attempts,
        error: outcome.error,
      });
      yield* persistState({
        ...state,
        threads: {
          ...state.threads,
          [threadId]: {
            ...queuedRecord,
            pendingBounces: replacePendingBounce(queuedRecord.pendingBounces ?? [], updatedPending),
          },
        },
      });
    },
  );

  const deliverReviewFailure = Effect.fn("HermesKanbanService.deliverReviewFailure")(function* (
    threadId: ThreadId,
    input: {
      readonly card: string;
      readonly reviewer: string;
      readonly problems: ReadonlyArray<string>;
      readonly uniqueTag: string;
      readonly alternateMessageIds?: ReadonlyArray<string>;
      readonly legacyContentMatchMessageIds?: ReadonlyArray<string>;
      readonly originRunId?: string | null;
      readonly reviewScript: string | null;
      readonly retryState?: ReviewDispatchRetryState;
    },
  ) {
    const loaded = yield* projections
      .getThreadRecords(threadId, ["messages", "runs", "runtimeRequests"])
      .pipe(
        Effect.catchTags({
          ProjectionStoreThreadNotFoundError: () => Effect.succeed(null),
        }),
      );
    const reviewMessageId = `${REVIEW_FAIL_BOUNCE_PREFIX}${encodeURIComponent(input.card)}:${input.uniqueTag}`;
    const baseCommandId = input.retryState?.baseCommandId ?? reviewMessageId;
    const effectiveOriginRunId = input.originRunId ?? input.retryState?.originRunId ?? null;
    const currentAttempts = input.retryState?.attempts ?? 0;
    const currentRetryAttempt = input.retryState?.retryAttempt ?? 0;

    if (loaded === null) {
      return {
        kind: "unreachable" as const,
        ...(input.retryState
          ? {
              retryState: {
                ...input.retryState,
                baseCommandId,
                exhausted: true,
                ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
              },
            }
          : {}),
      };
    }

    const { thread, messages, runs, runtimeRequests } = loaded;
    const altMessageIds = input.alternateMessageIds ?? [];
    const legacyContentIds = input.legacyContentMatchMessageIds ?? [];
    const matchesProjectedReviewMessage = (
      candidateMessages: ReadonlyArray<OrchestrationV2ConversationMessage>,
    ): boolean =>
      candidateMessages.some(
        (message) =>
          message.id === reviewMessageId ||
          message.id === baseCommandId ||
          altMessageIds.includes(message.id) ||
          (legacyContentIds.includes(message.id) &&
            doesProjectedMessageMatchReceipt(message, input.card, input.reviewer, input.problems)),
      );

    if (matchesProjectedReviewMessage(messages)) {
      return { kind: "delivered" as const };
    }

    if (effectiveOriginRunId !== null) {
      const originRun = runs.find((candidate) => candidate.id === effectiveOriginRunId);
      if (
        originRun === undefined ||
        originRun.status === "cancelled" ||
        originRun.status === "rolled_back"
      ) {
        return { kind: "stale" as const };
      }
    }

    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      thread.hermesRun != null ||
      isDelegatedAppThread(thread)
    ) {
      return {
        kind: "unreachable" as const,
        ...(input.retryState
          ? {
              retryState: {
                ...input.retryState,
                baseCommandId,
                exhausted: true,
                ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
              },
            }
          : {}),
      };
    }

    if (input.retryState?.exhausted === true || currentAttempts >= MAX_PENDING_BOUNCE_ATTEMPTS) {
      return {
        kind: "unreachable" as const,
        retryState: {
          retryAttempt: currentRetryAttempt,
          attempts: Math.max(currentAttempts, MAX_PENDING_BOUNCE_ATTEMPTS),
          baseCommandId,
          exhausted: true,
          ...(input.retryState?.ambiguousFinal !== undefined
            ? { ambiguousFinal: input.retryState.ambiguousFinal }
            : {}),
          ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
          ...(input.retryState?.escalationReason
            ? { escalationReason: input.retryState.escalationReason }
            : {}),
        },
      };
    }

    if (runs.some(isBusyRun)) {
      return { kind: "busy" as const };
    }
    if (runtimeRequests.some((req) => req.status === "pending")) return { kind: "busy" as const };

    const bulletLines = formatReviewFailBulletLines(input.problems);
    const reviewScript =
      input.reviewScript ?? "/Users/kvn/workspace/repos/home/tools/ask_review.py";
    const bounceText = [
      `[Hermes Kanban review FAIL: ${input.card} by ${input.reviewer}]`,
      "Independent verification failed on these contract items:",
      bulletLines,
      "",
      `Fix the failing items, verify them against real output, record \`ITEM <n> DONE: <evidence>\`, and re-submit with \`python3 ${reviewScript} submit ${input.card}\`.`,
    ].join("\n");

    let activeRetryAttempt = currentRetryAttempt;
    let outcome = yield* dispatchBounceMessage(threadId, {
      commandId: commandIdForRetry(baseCommandId, activeRetryAttempt),
      messageId: reviewMessageId,
      text: bounceText,
    });
    if (outcome.kind === "confirmed_reject" && outcome.previouslyRejected) {
      activeRetryAttempt += 1;
      outcome = yield* dispatchBounceMessage(threadId, {
        commandId: commandIdForRetry(baseCommandId, activeRetryAttempt),
        messageId: reviewMessageId,
        text: bounceText,
      });
    }
    if (outcome.kind === "delivered") {
      return { kind: "delivered" as const };
    }
    if (outcome.kind === "permanent_reject") {
      yield* Effect.logWarning("Hermes Kanban review-fail dispatch permanently rejected", {
        threadId,
        cardId: input.card,
        commandId: commandIdForRetry(baseCommandId, activeRetryAttempt),
        error: outcome.error,
      });
      return {
        kind: "unreachable" as const,
        retryState: {
          retryAttempt: activeRetryAttempt,
          attempts: MAX_PENDING_BOUNCE_ATTEMPTS,
          baseCommandId,
          exhausted: true,
          ambiguousFinal: false,
          ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
          escalationReason: `Review FAIL dispatch from ${input.reviewer} was permanently rejected by T3 thread ${threadId}.`,
        },
      };
    }
    const nextAttempts = currentAttempts + 1;
    const nextRetryAttempt =
      outcome.kind === "confirmed_reject" ? activeRetryAttempt + 1 : activeRetryAttempt;
    yield* Effect.logWarning("Hermes Kanban review-fail dispatch failed", {
      threadId,
      cardId: input.card,
      outcome: outcome.kind,
      commandId: commandIdForRetry(baseCommandId, nextRetryAttempt),
      attempts: nextAttempts,
      error: outcome.error,
    });
    if (nextAttempts >= MAX_PENDING_BOUNCE_ATTEMPTS) {
      if (outcome.kind === "ambiguous") {
        const rechecked = yield* projections
          .getThreadRecords(threadId, ["messages"])
          .pipe(Effect.orElseSucceed(() => null));
        if (rechecked !== null && matchesProjectedReviewMessage(rechecked.messages)) {
          return { kind: "delivered" as const };
        }
      }
      return {
        kind: "unreachable" as const,
        retryState: {
          retryAttempt: nextRetryAttempt,
          attempts: nextAttempts,
          baseCommandId,
          exhausted: true,
          ambiguousFinal: outcome.kind === "ambiguous",
          ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
          escalationReason: `Review FAIL dispatch from ${input.reviewer} failed after ${nextAttempts} attempt(s) on T3 thread ${threadId}.`,
        },
      };
    }
    return {
      kind: "retry" as const,
      retryState: {
        retryAttempt: nextRetryAttempt,
        attempts: nextAttempts,
        baseCommandId,
        exhausted: false,
        ambiguousFinal: false,
        ...(effectiveOriginRunId ? { originRunId: effectiveOriginRunId } : {}),
      },
    };
  });

  const deliverPendingBounce = Effect.fn("HermesKanbanService.deliverPendingBounce")(function* (
    runtime: BridgeRuntime,
    threadId: ThreadId,
    record: ThreadBridgeRecord,
    pending: PendingBridgeBounce,
  ) {
    if (pending.kind === "shallow" && !runtime.shallowBounceEnabled) {
      return "drop" as const;
    }
    if (pending.kind === "closeout" && !runtime.closeoutBounceEnabled) {
      return "drop" as const;
    }
    if (
      pending.kind === "shallow" &&
      pending.userMessageId &&
      record.shallowBouncedMessageIds.includes(pending.userMessageId)
    ) {
      return "already_delivered" as const;
    }
    if (
      pending.kind === "closeout" &&
      pending.cardId &&
      hasCardScopedEntry(
        record.closeoutBouncedCardIds,
        record.board,
        pending.board ?? record.board,
        pending.cardId,
      )
    ) {
      return "already_delivered" as const;
    }
    if (pending.kind === "closeout" && !pending.cardId) {
      return "drop" as const;
    }
    if (pending.cardId) {
      const cardBoard =
        pending.board ?? (pending.cardId === record.cardId ? record.board : undefined);
      if (
        cardBoard !== undefined &&
        hasCardScopedEntry(record.droppedCardIds, record.board, cardBoard, pending.cardId)
      ) {
        return "drop" as const;
      }
      const cardRes = readHermesKanbanCardByIdResult(runtime.kanbanHome, pending.cardId, cardBoard);
      if (!cardRes.ok) return "busy" as const;
      if (
        cardRes.card === null ||
        cardRes.card.status !== "ready" ||
        !isCardOwnedByThread(cardRes.card, threadId, {
          ...(cardBoard !== undefined ? { expectedBoard: cardBoard } : {}),
          requireT3Assignee: true,
        })
      ) {
        return "drop" as const;
      }
      if (
        hasCardScopedEntry(record.droppedCardIds, record.board, cardRes.card.board, cardRes.card.id)
      ) {
        return "drop" as const;
      }
      if (
        pending.kind === "closeout" &&
        hasCardScopedEntry(
          record.closeoutBouncedCardIds,
          record.board,
          cardRes.card.board,
          cardRes.card.id,
        )
      ) {
        return "already_delivered" as const;
      }
      if (pending.kind === "closeout") {
        const commentsRes = readHermesKanbanCommentsResult(
          runtime.kanbanHome,
          cardRes.card.board,
          cardRes.card.id,
        );
        if (!commentsRes.ok) return "busy" as const;
        const { total, unverifiedItems } = findUnverifiedContractItems(
          cardRes.card.body,
          commentsRes.comments,
          HERMES_KANBAN_T3_ASSIGNEE,
        );
        if (total === 0 || unverifiedItems.length === 0) {
          return "drop" as const;
        }
      }
    }

    const loaded = yield* projections
      .getThreadRecords(threadId, ["messages", "runs", "runtimeRequests"])
      .pipe(
        Effect.catchTags({
          ProjectionStoreThreadNotFoundError: () => Effect.succeed(null),
        }),
      );
    if (loaded === null) return "drop" as const;

    const { thread, messages, runs, runtimeRequests } = loaded;
    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      thread.hermesRun != null ||
      isDelegatedAppThread(thread)
    ) {
      return "drop" as const;
    }
    if (messages.some((message) => message.id === pending.messageId)) {
      return "already_delivered" as const;
    }
    if (runs.some(isBusyRun)) {
      return "busy" as const;
    }
    if (runtimeRequests.some((req) => req.status === "pending")) return "busy" as const;

    const originRun = runs.find((candidate) => candidate.id === pending.runId);
    if (
      originRun === undefined ||
      originRun.status === "cancelled" ||
      originRun.status === "rolled_back"
    ) {
      return "drop" as const;
    }
    if (
      pending.kind === "shallow" &&
      runs.some(
        (candidate) =>
          candidate.ordinal > originRun.ordinal &&
          candidate.status !== "cancelled" &&
          candidate.status !== "rolled_back",
      )
    ) {
      return "drop" as const;
    }

    const currentAttempts = pending.attempts ?? 0;
    if (currentAttempts >= MAX_PENDING_BOUNCE_ATTEMPTS) {
      return "drop" as const;
    }
    const baseCommandId = pending.baseCommandId ?? pending.commandId;
    let activeRetryAttempt = pending.retryAttempt ?? 0;
    let activeCommandId =
      activeRetryAttempt > 0
        ? commandIdForRetry(baseCommandId, activeRetryAttempt)
        : pending.commandId;

    let outcome = yield* dispatchBounceMessage(threadId, {
      commandId: activeCommandId,
      messageId: pending.messageId,
      text: pending.text,
    });
    if (outcome.kind === "confirmed_reject" && outcome.previouslyRejected) {
      activeRetryAttempt += 1;
      activeCommandId = commandIdForRetry(baseCommandId, activeRetryAttempt);
      outcome = yield* dispatchBounceMessage(threadId, {
        commandId: activeCommandId,
        messageId: pending.messageId,
        text: pending.text,
      });
    }
    if (outcome.kind === "delivered") {
      return "delivered" as const;
    }
    if (outcome.kind === "permanent_reject") {
      yield* Effect.logWarning("Dropping permanently rejected pending Hermes Kanban bounce", {
        threadId,
        kind: pending.kind,
        commandId: activeCommandId,
        error: outcome.error,
      });
      return "drop" as const;
    }
    const nextAttempts = currentAttempts + 1;
    const nextRetryAttempt =
      outcome.kind === "confirmed_reject" ? activeRetryAttempt + 1 : activeRetryAttempt;
    const nextCommandId = commandIdForRetry(baseCommandId, nextRetryAttempt);
    yield* Effect.logWarning("Pending Hermes Kanban bounce dispatch retry failed", {
      threadId,
      kind: pending.kind,
      outcome: outcome.kind,
      commandId: nextCommandId,
      attempts: nextAttempts,
      error: outcome.error,
    });
    if (nextAttempts >= MAX_PENDING_BOUNCE_ATTEMPTS) {
      if (outcome.kind === "ambiguous") {
        const rechecked = yield* projections
          .getThreadRecords(threadId, ["messages"])
          .pipe(Effect.orElseSucceed(() => null));
        if (rechecked !== null && rechecked.messages.some((m) => m.id === pending.messageId)) {
          return "already_delivered" as const;
        }
      }
      return "drop" as const;
    }
    return {
      kind: "retry" as const,
      pending: {
        ...pending,
        baseCommandId,
        retryAttempt: nextRetryAttempt,
        commandId: nextCommandId,
        attempts: nextAttempts,
      },
    };
  });

  const syncReviews = mutex.withPermits(1)(
    Effect.gen(function* () {
      const runtime = yield* resolveRuntime;
      if (runtime === null) return;

      let state = yield* Ref.get(stateRef);
      let dirty = false;
      const threads = { ...state.threads };
      const dispatchedThreadIds = new Set<string>();

      // Retry any failed shallow-exit or contract-closeout dispatches durably with stable command IDs.
      for (const [threadIdRaw, record] of Object.entries(threads)) {
        const pendingList = record.pendingBounces ?? [];
        if (pendingList.length === 0) continue;
        let currentRecord = record;
        let recordDirty = false;
        for (const pending of pendingList) {
          const outcome = yield* deliverPendingBounce(
            runtime,
            ThreadId.make(threadIdRaw),
            currentRecord,
            pending,
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to retry pending Hermes Kanban bounce dispatch", {
                threadId: threadIdRaw,
                kind: pending.kind,
                commandId: pending.commandId,
                cause,
              }).pipe(Effect.as("busy" as const)),
            ),
          );
          if (outcome === "delivered" || outcome === "already_delivered") {
            currentRecord = markBounceDelivered(currentRecord, pending);
            recordDirty = true;
            if (outcome === "delivered") {
              dispatchedThreadIds.add(threadIdRaw);
              break;
            }
          } else if (outcome === "drop") {
            currentRecord = {
              ...currentRecord,
              pendingBounces: removePendingBounce(
                currentRecord.pendingBounces ?? [],
                pending.messageId,
              ),
            };
            recordDirty = true;
          } else if (typeof outcome === "object" && outcome.kind === "retry") {
            currentRecord = {
              ...currentRecord,
              pendingBounces: replacePendingBounce(
                currentRecord.pendingBounces ?? [],
                outcome.pending,
              ),
            };
            recordDirty = true;
            break;
          } else {
            break;
          }
        }
        if (recordDirty) {
          threads[threadIdRaw] = currentRecord;
          dirty = true;
        }
      }

      // Scan ALL open `ask:t3:*` cards from Hermes Kanban (handles restart recovery & multi-card threads).
      const boardRes = readHermesKanbanCardsByPrefixResult(
        runtime.kanbanHome,
        `${ASK_KEY_PREFIX}${HERMES_KANBAN_T3_ASSIGNEE}:`,
      );
      if (!boardRes.ok) {
        if (dirty) {
          state = { version: 2, threads };
          yield* persistState(state);
        }
        yield* Effect.logWarning("Hermes Kanban review sweep skipped due to DB read error", {
          error: boardRes.error,
        });
        return;
      }

      const openCardsByThread = new Map<string, HermesKanbanCardRow[]>();
      for (const card of boardRes.cards) {
        if (isTerminalKanbanStatus(card.status)) continue;
        const resolvedTid = threadIdFromAskKey(card.idempotencyKey);
        if (!resolvedTid) continue;
        if (card.status !== "review" && card.assignee !== HERMES_KANBAN_T3_ASSIGNEE) continue;
        if (!threads[resolvedTid]) {
          threads[resolvedTid] = recordFromBoardCard(card, resolvedTid);
          dirty = true;
        }
        const bucket = openCardsByThread.get(resolvedTid) ?? [];
        bucket.push(card);
        openCardsByThread.set(resolvedTid, bucket);
      }

      for (const [threadIdRaw, record] of Object.entries(threads)) {
        const candidateCards = [...(openCardsByThread.get(threadIdRaw) ?? [])];
        if (
          record.cardId &&
          !candidateCards.some((c) => c.board === record.board && c.id === record.cardId)
        ) {
          const singleRes = readHermesKanbanCardByIdResult(
            runtime.kanbanHome,
            record.cardId,
            record.board,
          );
          if (
            singleRes.ok &&
            singleRes.card &&
            !isTerminalKanbanStatus(singleRes.card.status) &&
            isCardOwnedByThread(singleRes.card, threadIdRaw, {
              expectedBoard: record.board,
              requireT3Assignee: singleRes.card.status !== "review",
            })
          ) {
            candidateCards.push(singleRes.card);
          }
        }

        let deliveredReceipts = record.deliveredReviewReceipts;
        const reviewSubmissionByKey: Record<string, number> = {
          ...record.reviewSubmissionByKey,
        };
        const reviewRetryByKey: Record<string, ReviewDispatchRetryState> = {
          ...record.reviewRetryByKey,
        };
        const reviewWatermarkByCard: Record<string, number> = {
          ...record.reviewWatermarkByCard,
        };
        const lastSubmittedOriginByCard: Record<string, SubmittedOriginState> = {
          ...record.lastSubmittedOriginByCard,
        };
        let escalatedIds = record.escalatedCardIds ?? [];
        let reviewBounceCount = record.reviewBounceCount;
        const bounceByCard: Record<string, number> = { ...record.reviewBounceCountByCard };
        let recordDirty = false;

        const buildUpdatedRecord = (): ThreadBridgeRecord => ({
          ...record,
          deliveredReviewReceipts: deliveredReceipts,
          reviewSubmissionByKey: pruneReviewSubmissionMap(reviewSubmissionByKey, deliveredReceipts),
          reviewRetryByKey,
          reviewWatermarkByCard,
          lastSubmittedOriginByCard,
          escalatedCardIds: escalatedIds,
          reviewBounceCount,
          reviewBounceCountByCard: bounceByCard,
        });

        for (const card of candidateCards) {
          if (hasCardScopedEntry(record.droppedCardIds, record.board, card.board, card.id)) {
            continue;
          }
          const cardScope = cardScopeKey(card.board, card.id);
          // Observing a card back in review seals any prior round's keys against cross-round pairing
          // and advances the persisted submission watermark.
          if (card.status === "review") {
            const sealed = sealDeliveredReviewKeysForCard(
              deliveredReceipts,
              record.board,
              card.board,
              card.id,
            );
            if (sealed !== deliveredReceipts) {
              deliveredReceipts = sealed;
              recordDirty = true;
            }
            const reviewReqInReview = readReviewRequestedEventsResult(
              runtime.kanbanHome,
              card.board,
              card.id,
            );
            if (reviewReqInReview.ok) {
              const latestReqId = reviewReqInReview.events.at(-1)?.eventId ?? 0;
              if (latestReqId > (reviewWatermarkByCard[cardScope] ?? 0)) {
                reviewWatermarkByCard[cardScope] = latestReqId;
                recordDirty = true;
              }
            }
            continue;
          }
          // Only act once the reviewer actually reopened the card back onto `t3`.
          if (
            (card.status !== "ready" && card.status !== "todo") ||
            card.assignee !== HERMES_KANBAN_T3_ASSIGNEE
          ) {
            continue;
          }
          if (dispatchedThreadIds.has(threadIdRaw)) continue;

          const receiptRes = readAskReviewReceiptResult(runtime.intakeStateDir, card.id);
          const changeEventRes = readLatestChangesRequestedEventResult(
            runtime.kanbanHome,
            card.board,
            card.id,
          );
          const reviewReqRes = readReviewRequestedEventsResult(
            runtime.kanbanHome,
            card.board,
            card.id,
          );
          if (!receiptRes.ok || !changeEventRes.ok || !reviewReqRes.ok) {
            if (!receiptRes.ok) {
              yield* Effect.logWarning(
                "Hermes Kanban review receipt read failed; retrying next sweep",
                {
                  threadId: threadIdRaw,
                  cardId: card.id,
                  error: receiptRes.error,
                },
              );
            }
            continue;
          }
          const rawReceipt = receiptRes.receipt;
          const failReceipt =
            rawReceipt !== null &&
            rawReceipt.verdict === "fail" &&
            rawReceipt.card === card.id &&
            rawReceipt.board === card.board
              ? rawReceipt
              : null;
          const changeEvent = changeEventRes.event;
          const reviewReqEvents = reviewReqRes.events;

          const encBoard = encodeURIComponent(card.board);
          const encCard = encodeURIComponent(card.id);
          const receiptContentHash = failReceipt ? computeReceiptContentHashV2(failReceipt) : null;
          const receiptKey =
            failReceipt && receiptContentHash
              ? `receipt:v2:${encBoard}:${encCard}:${failReceipt.at}:${receiptContentHash}`
              : null;
          const eventKey = changeEvent
            ? `event:v2:${encBoard}:${encCard}:${changeEvent.eventId}`
            : null;
          const receiptPairedKey = receiptKey ? `paired:${receiptKey}` : null;
          const eventPairedKey = eventKey ? `paired:${eventKey}` : null;
          const receiptUniqueTag =
            failReceipt && receiptContentHash
              ? `${encBoard}:r-${failReceipt.at}-${receiptContentHash}`
              : null;
          const eventUniqueTag = changeEvent ? `${encBoard}:e-${changeEvent.eventId}` : null;
          const receiptRetryKey = receiptUniqueTag
            ? `${REVIEW_FAIL_BOUNCE_PREFIX}${encCard}:${receiptUniqueTag}`
            : null;
          const eventRetryKey = eventUniqueTag
            ? `${REVIEW_FAIL_BOUNCE_PREFIX}${encCard}:${eventUniqueTag}`
            : null;

          // Migrate legacy v1 delivered/paired/submission/retry records cleanly without replaying
          // already-delivered receipts or blindly suppressing distinct same-second receipts.
          const allowLegacyBoardMatch = card.board === record.board || card.board === "default";
          const legacyEventKey = changeEvent
            ? `event:${changeEvent.card}:${changeEvent.eventId}`
            : null;
          const legacyEventMsgId = changeEvent
            ? `${REVIEW_FAIL_BOUNCE_PREFIX}${changeEvent.card}:e-${changeEvent.eventId}`
            : null;
          if (
            allowLegacyBoardMatch &&
            eventKey !== null &&
            legacyEventKey !== null &&
            !deliveredReceipts.includes(eventKey) &&
            deliveredReceipts.includes(legacyEventKey)
          ) {
            deliveredReceipts = migrateLegacyDeliveredKey(
              deliveredReceipts,
              reviewSubmissionByKey,
              legacyEventKey,
              eventKey,
            );
            recordDirty = true;
          }
          if (
            allowLegacyBoardMatch &&
            eventRetryKey !== null &&
            legacyEventMsgId !== null &&
            reviewRetryByKey[eventRetryKey] === undefined &&
            reviewRetryByKey[legacyEventMsgId] !== undefined
          ) {
            const legacyRetry = reviewRetryByKey[legacyEventMsgId]!;
            reviewRetryByKey[eventRetryKey] = {
              ...legacyRetry,
              baseCommandId: legacyRetry.baseCommandId ?? legacyEventMsgId,
            };
            delete reviewRetryByKey[legacyEventMsgId];
            recordDirty = true;
          }

          const legacyReceipt = failReceipt ? computeLegacyReceiptIdentity(failReceipt) : null;
          const hasExistingV2ReceiptAtSameSecond =
            failReceipt !== null &&
            deliveredReceipts.some((k) =>
              k.startsWith(`receipt:v2:${encBoard}:${encCard}:${failReceipt.at}:`),
            );
          if (
            allowLegacyBoardMatch &&
            failReceipt !== null &&
            receiptKey !== null &&
            legacyReceipt !== null &&
            !deliveredReceipts.includes(receiptKey)
          ) {
            const matchedLegacyKeys = [
              legacyReceipt.keyC,
              ...(legacyReceipt.keyB ? [legacyReceipt.keyB] : []),
              legacyReceipt.keyA,
            ].filter((k) => deliveredReceipts.includes(k));
            if (matchedLegacyKeys.length > 0) {
              const projectedCheck = yield* projections
                .getThreadRecords(ThreadId.make(threadIdRaw), ["messages"])
                .pipe(
                  Effect.map((loaded) => ({ ok: true as const, messages: loaded.messages })),
                  Effect.catchTags({
                    ProjectionStoreThreadNotFoundError: () =>
                      Effect.succeed({
                        ok: true as const,
                        messages: [] as ReadonlyArray<OrchestrationV2ConversationMessage>,
                      }),
                  }),
                  Effect.catchCause(() =>
                    Effect.succeed({
                      ok: false as const,
                      messages: [] as ReadonlyArray<OrchestrationV2ConversationMessage>,
                    }),
                  ),
                );
              if (!projectedCheck.ok) continue;
              const legacyMsgC = projectedCheck.messages.find((m) => m.id === legacyReceipt.msgIdC);
              const legacyMsgTs = projectedCheck.messages.find(
                (m) => m.id === legacyReceipt.msgIdTimestamp,
              );
              const hasLegacyCKey = matchedLegacyKeys.includes(legacyReceipt.keyC);
              const canMigrate = (() => {
                if (hasLegacyCKey) {
                  if (legacyMsgC !== undefined) {
                    return doesProjectedMessageMatchReceipt(
                      legacyMsgC,
                      failReceipt.card,
                      failReceipt.reviewer,
                      failReceipt.problems,
                    );
                  }
                  return !hasExistingV2ReceiptAtSameSecond;
                }
                if (legacyMsgTs !== undefined) {
                  return doesProjectedMessageMatchReceipt(
                    legacyMsgTs,
                    failReceipt.card,
                    failReceipt.reviewer,
                    failReceipt.problems,
                  );
                }
                return !hasExistingV2ReceiptAtSameSecond;
              })();
              if (canMigrate) {
                for (const legacyKey of matchedLegacyKeys) {
                  deliveredReceipts = migrateLegacyDeliveredKey(
                    deliveredReceipts,
                    reviewSubmissionByKey,
                    legacyKey,
                    receiptKey,
                  );
                }
                recordDirty = true;
              }
            }
          }
          if (
            allowLegacyBoardMatch &&
            receiptRetryKey !== null &&
            legacyReceipt !== null &&
            reviewRetryByKey[receiptRetryKey] === undefined &&
            reviewRetryByKey[legacyReceipt.msgIdC] !== undefined
          ) {
            const legacyRetry = reviewRetryByKey[legacyReceipt.msgIdC]!;
            reviewRetryByKey[receiptRetryKey] = {
              ...legacyRetry,
              baseCommandId: legacyRetry.baseCommandId ?? legacyReceipt.msgIdC,
            };
            delete reviewRetryByKey[legacyReceipt.msgIdC];
            recordDirty = true;
          }

          let hasNewReceipt = receiptKey !== null && !deliveredReceipts.includes(receiptKey);
          let hasNewEvent = eventKey !== null && !deliveredReceipts.includes(eventKey);
          if (!hasNewReceipt && !hasNewEvent) continue;

          const latestReviewReq = reviewReqEvents.at(-1);
          const latestReviewReqId = latestReviewReq?.eventId ?? 0;
          const receiptSubmissionId = failReceipt
            ? submissionIdForReceipt(reviewReqEvents, failReceipt)
            : 0;
          const eventSubmissionId = changeEvent
            ? submissionIdForEvent(reviewReqEvents, changeEvent)
            : 0;
          const persistedWatermark = reviewWatermarkByCard[cardScope] ?? 0;
          const maxKnownSubmissionId = Math.max(
            persistedWatermark,
            latestReviewReqId,
            receiptSubmissionId,
            eventSubmissionId,
          );

          const hasAuthoritativeSubmission =
            receiptSubmissionId > 0 && receiptSubmissionId === eventSubmissionId;
          const hasAuthoritativeIdentityMatch =
            failReceipt !== null &&
            changeEvent !== null &&
            reviewIdentitiesShareAuthoritativeMatch(failReceipt, changeEvent);
          const sameRoundPair =
            failReceipt !== null &&
            changeEvent !== null &&
            receiptSubmissionId === eventSubmissionId &&
            reviewIdentitiesCompatible(failReceipt, changeEvent) &&
            (hasAuthoritativeSubmission ||
              hasAuthoritativeIdentityMatch ||
              Math.abs(changeEvent.createdAt - failReceipt.at) <= SAME_REVIEW_ROUND_WINDOW_S);

          // Retire superseded artifacts independently of whether the newer round was already acked.
          const receiptSupersededBySubmission =
            failReceipt !== null &&
            ((receiptSubmissionId > 0 && receiptSubmissionId < maxKnownSubmissionId) ||
              (receiptSubmissionId === 0 &&
                maxKnownSubmissionId > 0 &&
                (latestReviewReq === undefined || failReceipt.at < latestReviewReq.createdAt)));
          const receiptSupersededByEvent =
            failReceipt !== null &&
            changeEvent !== null &&
            !sameRoundPair &&
            (eventSubmissionId > receiptSubmissionId ||
              (eventSubmissionId === receiptSubmissionId &&
                changeEvent.createdAt > failReceipt.at));
          if (
            hasNewReceipt &&
            receiptKey !== null &&
            (receiptSupersededBySubmission || receiptSupersededByEvent)
          ) {
            deliveredReceipts = appendBounded(deliveredReceipts, receiptKey, MAX_RECEIPT_IDS);
            if (receiptPairedKey) {
              deliveredReceipts = appendBounded(
                deliveredReceipts,
                receiptPairedKey,
                MAX_RECEIPT_IDS,
              );
            }
            reviewSubmissionByKey[receiptKey] = receiptSubmissionId;
            if (receiptRetryKey) delete reviewRetryByKey[receiptRetryKey];
            hasNewReceipt = false;
            recordDirty = true;
          }

          const eventSupersededBySubmission =
            changeEvent !== null &&
            ((eventSubmissionId > 0 && eventSubmissionId < maxKnownSubmissionId) ||
              (eventSubmissionId === 0 &&
                maxKnownSubmissionId > 0 &&
                (latestReviewReq === undefined || changeEvent.eventId < latestReviewReq.eventId)));
          const eventSupersededByReceipt =
            changeEvent !== null &&
            failReceipt !== null &&
            !sameRoundPair &&
            (receiptSubmissionId > eventSubmissionId ||
              (receiptSubmissionId === eventSubmissionId &&
                failReceipt.at > changeEvent.createdAt));
          if (
            hasNewEvent &&
            eventKey !== null &&
            (eventSupersededBySubmission || eventSupersededByReceipt)
          ) {
            deliveredReceipts = appendBounded(deliveredReceipts, eventKey, MAX_RECEIPT_IDS);
            if (eventPairedKey) {
              deliveredReceipts = appendBounded(deliveredReceipts, eventPairedKey, MAX_RECEIPT_IDS);
            }
            reviewSubmissionByKey[eventKey] = eventSubmissionId;
            if (eventRetryKey) delete reviewRetryByKey[eventRetryKey];
            hasNewEvent = false;
            recordDirty = true;
          }

          if (!hasNewReceipt && !hasNewEvent) continue;

          // Match late-arriving counterparts across sweeps ONLY within the exact same submission
          // round (no intervening resubmission / review_requested boundary).
          if (
            hasNewEvent &&
            !hasNewReceipt &&
            sameRoundPair &&
            receiptKey !== null &&
            receiptPairedKey !== null &&
            eventKey !== null &&
            eventPairedKey !== null &&
            deliveredReceipts.includes(receiptKey) &&
            !deliveredReceipts.includes(receiptPairedKey)
          ) {
            const savedSub = reviewSubmissionByKey[receiptKey];
            const sameSubmissionBoundary =
              savedSub !== undefined
                ? maxKnownSubmissionId <= savedSub && eventSubmissionId === savedSub
                : maxKnownSubmissionId === 0 && receiptSubmissionId === eventSubmissionId;
            if (sameSubmissionBoundary) {
              deliveredReceipts = appendBounded(deliveredReceipts, eventKey, MAX_RECEIPT_IDS);
              deliveredReceipts = appendBounded(
                deliveredReceipts,
                receiptPairedKey,
                MAX_RECEIPT_IDS,
              );
              deliveredReceipts = appendBounded(deliveredReceipts, eventPairedKey, MAX_RECEIPT_IDS);
              reviewSubmissionByKey[eventKey] = eventSubmissionId;
              recordDirty = true;
              continue;
            }
          }
          if (
            hasNewReceipt &&
            !hasNewEvent &&
            sameRoundPair &&
            eventKey !== null &&
            eventPairedKey !== null &&
            receiptKey !== null &&
            receiptPairedKey !== null &&
            deliveredReceipts.includes(eventKey) &&
            !deliveredReceipts.includes(eventPairedKey)
          ) {
            const savedSub = reviewSubmissionByKey[eventKey];
            const sameSubmissionBoundary =
              savedSub !== undefined
                ? maxKnownSubmissionId <= savedSub && receiptSubmissionId === savedSub
                : maxKnownSubmissionId === 0 && receiptSubmissionId === eventSubmissionId;
            if (sameSubmissionBoundary) {
              deliveredReceipts = appendBounded(deliveredReceipts, receiptKey, MAX_RECEIPT_IDS);
              deliveredReceipts = appendBounded(deliveredReceipts, eventPairedKey, MAX_RECEIPT_IDS);
              deliveredReceipts = appendBounded(
                deliveredReceipts,
                receiptPairedKey,
                MAX_RECEIPT_IDS,
              );
              reviewSubmissionByKey[receiptKey] = receiptSubmissionId;
              recordDirty = true;
              continue;
            }
          }

          // Collect all keys belonging to this review round so a FAIL that writes BOTH a receipt
          // and a native `changes_requested` event bounces ONCE.
          const keysToAck: string[] = [];
          const staleRetireKeys: string[] = [];
          const submissionEntries: Array<readonly [string, number]> = [];
          const retryKeysToClear: string[] = [];
          let chosenKind: "receipt" | "event";
          let failurePayload: {
            readonly card: string;
            readonly reviewer: string;
            readonly problems: ReadonlyArray<string>;
            readonly uniqueTag: string;
            readonly alternateMessageIds?: ReadonlyArray<string>;
            readonly legacyContentMatchMessageIds?: ReadonlyArray<string>;
          };

          const preferInFlightEventRetry =
            hasNewReceipt &&
            hasNewEvent &&
            sameRoundPair &&
            eventRetryKey !== null &&
            reviewRetryByKey[eventRetryKey] !== undefined &&
            (receiptRetryKey === null || reviewRetryByKey[receiptRetryKey] === undefined);

          if (
            hasNewReceipt &&
            failReceipt &&
            receiptKey &&
            receiptUniqueTag &&
            !preferInFlightEventRetry
          ) {
            chosenKind = "receipt";
            keysToAck.push(receiptKey);
            if (receiptPairedKey) staleRetireKeys.push(receiptPairedKey);
            submissionEntries.push([receiptKey, receiptSubmissionId]);
            const altIds: string[] = [];
            if (
              hasNewEvent &&
              changeEvent &&
              eventKey &&
              receiptPairedKey &&
              eventPairedKey &&
              sameRoundPair
            ) {
              keysToAck.push(eventKey, receiptPairedKey, eventPairedKey);
              submissionEntries.push([eventKey, eventSubmissionId]);
              if (eventRetryKey) {
                altIds.push(eventRetryKey);
                retryKeysToClear.push(eventRetryKey);
              }
              if (allowLegacyBoardMatch && legacyEventMsgId) {
                altIds.push(legacyEventMsgId);
              }
            }
            const legacyContentIds =
              allowLegacyBoardMatch && !hasExistingV2ReceiptAtSameSecond && legacyReceipt
                ? [legacyReceipt.msgIdC, legacyReceipt.msgIdTimestamp]
                : [];
            failurePayload = {
              card: failReceipt.card,
              reviewer: failReceipt.reviewer,
              problems: failReceipt.problems,
              uniqueTag: receiptUniqueTag,
              ...(altIds.length > 0 ? { alternateMessageIds: altIds } : {}),
              ...(legacyContentIds.length > 0
                ? { legacyContentMatchMessageIds: legacyContentIds }
                : {}),
            };
          } else if (hasNewEvent && changeEvent && eventKey && eventUniqueTag) {
            chosenKind = "event";
            keysToAck.push(eventKey);
            if (eventPairedKey) staleRetireKeys.push(eventPairedKey);
            submissionEntries.push([eventKey, eventSubmissionId]);
            const altIds: string[] = [];
            if (allowLegacyBoardMatch && legacyEventMsgId) {
              altIds.push(legacyEventMsgId);
            }
            const legacyContentIds: string[] = [];
            if (hasNewReceipt && receiptKey && receiptPairedKey && sameRoundPair) {
              keysToAck.push(receiptKey, receiptPairedKey);
              if (eventPairedKey) keysToAck.push(eventPairedKey);
              submissionEntries.push([receiptKey, receiptSubmissionId]);
              if (receiptRetryKey) {
                altIds.push(receiptRetryKey);
                retryKeysToClear.push(receiptRetryKey);
              }
              if (allowLegacyBoardMatch && !hasExistingV2ReceiptAtSameSecond && legacyReceipt) {
                legacyContentIds.push(legacyReceipt.msgIdC, legacyReceipt.msgIdTimestamp);
              }
            }
            failurePayload = {
              card: changeEvent.card,
              reviewer: changeEvent.reviewer,
              problems: [changeEvent.reason],
              uniqueTag: eventUniqueTag,
              ...(altIds.length > 0 ? { alternateMessageIds: altIds } : {}),
              ...(legacyContentIds.length > 0
                ? { legacyContentMatchMessageIds: legacyContentIds }
                : {}),
            };
          } else {
            continue;
          }

          const targetSubmissionId =
            chosenKind === "receipt" ? receiptSubmissionId : eventSubmissionId;
          const reviewRetryKey = `${REVIEW_FAIL_BOUNCE_PREFIX}${encCard}:${failurePayload.uniqueTag}`;
          const existingRetryState = reviewRetryByKey[reviewRetryKey];
          const matchingReviewReq =
            targetSubmissionId > 0
              ? reviewReqEvents.find((ev) => ev.eventId === targetSubmissionId)
              : undefined;
          const savedOrigin = lastSubmittedOriginByCard[cardScope];
          const resolvedOriginRunId =
            matchingReviewReq?.originRunId ??
            existingRetryState?.originRunId ??
            (savedOrigin !== undefined && savedOrigin.submissionEventId === targetSubmissionId
              ? savedOrigin.runId
              : null);

          const currentBounces = bounceCountForCard(record, card.board, card.id, bounceByCard);
          if (currentBounces >= MAX_REVIEW_BOUNCES_PER_CARD) {
            if (resolvedOriginRunId !== null) {
              const originCheck = yield* projections
                .getThreadRecords(ThreadId.make(threadIdRaw), ["runs"])
                .pipe(
                  Effect.map((loaded) => ({ ok: true as const, runs: loaded.runs })),
                  Effect.catchTags({
                    ProjectionStoreThreadNotFoundError: () =>
                      Effect.succeed({ ok: true as const, runs: null }),
                  }),
                  Effect.catchCause(() => Effect.succeed({ ok: false as const, runs: null })),
                );
              if (!originCheck.ok) continue;
              if (originCheck.runs !== null) {
                const originRun = originCheck.runs.find(
                  (candidate) => candidate.id === resolvedOriginRunId,
                );
                if (
                  originRun === undefined ||
                  originRun.status === "cancelled" ||
                  originRun.status === "rolled_back"
                ) {
                  delete reviewRetryByKey[reviewRetryKey];
                  for (const rk of retryKeysToClear) delete reviewRetryByKey[rk];
                  for (const k of keysToAck) {
                    deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
                  }
                  for (const k of staleRetireKeys) {
                    deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
                  }
                  for (const [k, sub] of submissionEntries) {
                    reviewSubmissionByKey[k] = sub;
                  }
                  recordDirty = true;
                  continue;
                }
              }
            }
            if (!hasCardScopedEntry(escalatedIds, record.board, card.board, card.id)) {
              const escalated = yield* escalateStuckCard(
                runtime,
                card,
                threadIdRaw,
                `T3 review bounce cap (${MAX_REVIEW_BOUNCES_PER_CARD}) reached after repeated FAIL from ${failurePayload.reviewer}: ${failurePayload.problems.join("; ").slice(0, 300)}`,
              );
              if (escalated) {
                delete reviewRetryByKey[reviewRetryKey];
                for (const rk of retryKeysToClear) delete reviewRetryByKey[rk];
                for (const k of keysToAck) {
                  deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
                }
                for (const [k, sub] of submissionEntries) {
                  reviewSubmissionByKey[k] = sub;
                }
                if (targetSubmissionId > 0) {
                  reviewWatermarkByCard[cardScope] = Math.max(
                    reviewWatermarkByCard[cardScope] ?? 0,
                    targetSubmissionId,
                  );
                }
                escalatedIds = appendBounded(escalatedIds, cardScope, MAX_HISTORY_IDS);
                recordDirty = true;
              }
            }
            continue;
          }

          const delivery = yield* deliverReviewFailure(ThreadId.make(threadIdRaw), {
            ...failurePayload,
            originRunId: resolvedOriginRunId,
            reviewScript: runtime.askReviewScript,
            ...(existingRetryState ? { retryState: existingRetryState } : {}),
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to dispatch Hermes Kanban review-fail bounce", {
                threadId: threadIdRaw,
                cardId: card.id,
                cause,
              }).pipe(Effect.as({ kind: "busy" as const })),
            ),
          );

          if (delivery.kind === "delivered") {
            delete reviewRetryByKey[reviewRetryKey];
            for (const rk of retryKeysToClear) delete reviewRetryByKey[rk];
            for (const k of keysToAck) {
              deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
            }
            for (const [k, sub] of submissionEntries) {
              reviewSubmissionByKey[k] = sub;
            }
            if (targetSubmissionId > 0) {
              reviewWatermarkByCard[cardScope] = Math.max(
                reviewWatermarkByCard[cardScope] ?? 0,
                targetSubmissionId,
              );
            }
            const nextBounceCount = currentBounces + 1;
            if (record.cardId === card.id && record.board === card.board) {
              reviewBounceCount = nextBounceCount;
            }
            bounceByCard[cardScope] = nextBounceCount;
            dispatchedThreadIds.add(threadIdRaw);
            recordDirty = true;
          } else if (delivery.kind === "stale") {
            delete reviewRetryByKey[reviewRetryKey];
            for (const rk of retryKeysToClear) delete reviewRetryByKey[rk];
            for (const k of keysToAck) {
              deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
            }
            for (const k of staleRetireKeys) {
              deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
            }
            for (const [k, sub] of submissionEntries) {
              reviewSubmissionByKey[k] = sub;
            }
            recordDirty = true;
          } else if (delivery.kind === "retry") {
            reviewRetryByKey[reviewRetryKey] = delivery.retryState;
            recordDirty = true;
          } else if (delivery.kind === "unreachable") {
            if (delivery.retryState) {
              reviewRetryByKey[reviewRetryKey] = delivery.retryState;
              recordDirty = true;
              threads[threadIdRaw] = buildUpdatedRecord();
              dirty = true;
              state = { version: 2, threads };
              yield* persistState(state);
            }
            if (!hasCardScopedEntry(escalatedIds, record.board, card.board, card.id)) {
              const escalated = yield* escalateStuckCard(
                runtime,
                card,
                threadIdRaw,
                delivery.retryState?.escalationReason ??
                  `Cannot deliver review FAIL from ${failurePayload.reviewer}: T3 thread ${threadIdRaw} is archived, settled, or unavailable.`,
              );
              if (escalated) {
                delete reviewRetryByKey[reviewRetryKey];
                for (const rk of retryKeysToClear) delete reviewRetryByKey[rk];
                for (const k of keysToAck) {
                  deliveredReceipts = appendBounded(deliveredReceipts, k, MAX_RECEIPT_IDS);
                }
                for (const [k, sub] of submissionEntries) {
                  reviewSubmissionByKey[k] = sub;
                }
                if (targetSubmissionId > 0) {
                  reviewWatermarkByCard[cardScope] = Math.max(
                    reviewWatermarkByCard[cardScope] ?? 0,
                    targetSubmissionId,
                  );
                }
                escalatedIds = appendBounded(escalatedIds, cardScope, MAX_HISTORY_IDS);
                recordDirty = true;
              }
            }
          }
        }

        if (recordDirty) {
          threads[threadIdRaw] = buildUpdatedRecord();
          dirty = true;
        }
      }

      if (dirty) {
        state = { version: 2, threads };
        yield* persistState(state);
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Hermes Kanban review receipt sweep failed", { cause }),
      ),
    ),
  );

  const handleEvent: HermesKanbanServiceShape["handleEvent"] = (event) => {
    if (event.type === "message.updated" && event.payload.role === "user") {
      return handleUserMessage(event.payload);
    }
    if (event.type === "run.updated" && event.payload.status === "completed") {
      return handleRunCompleted(event.payload);
    }
    return Effect.void;
  };

  const start: HermesKanbanServiceShape["start"] = Effect.fn("HermesKanbanService.start")(
    function* () {
      const runtime = yield* resolveRuntime;
      if (runtime !== null) {
        const scriptCheck = validateAskReviewScript(runtime.askReviewScript);
        if (!scriptCheck.ok) {
          yield* Effect.logError(
            "Hermes Kanban bridge startup check: ask_review.py is incompatible; auto-submit disabled until kvnloo/home#1112 is deployed",
            { reason: scriptCheck.reason },
          );
        }
      }
      // Restart domain-event subscription on stream errors instead of silently dying forever.
      yield* forkParked(
        Stream.runForEach(orchestrator.streamDomainEvents, handleEvent).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Hermes Kanban domain-event stream failed; restarting subscription", {
              cause,
            }),
          ),
          Effect.repeat(Schedule.spaced(STREAM_RESTART_DELAY)),
          Effect.asVoid,
        ),
      );
      yield* forkParked(
        syncReviews.pipe(Effect.repeat(Schedule.spaced(REVIEW_SWEEP_INTERVAL)), Effect.asVoid),
      );
    },
  );

  return HermesKanbanService.of({ start, syncReviews, handleEvent });
});

export const layer = Layer.effect(HermesKanbanService, make);
