// @effect-diagnostics nodeBuiltinImport:off
/**
 * Bridges human T3 threads into Hermes Kanban (`ask:t3:<threadId>`, `--assignee t3`), runs the
 * 0ms B3 shallow-exit + contract-closeout checks, and bounces reviewer FAILs back into the thread.
 * Inert when no local Hermes Kanban store or enabled Hermes instance exists, or bridge is off.
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  CommandId,
  isDelegatedAppThread,
  MessageId,
  ThreadId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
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
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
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
  findOpenDuplicateAskCard,
  findUnverifiedContractItems,
  formatAskCardTitle,
  hasLocalHermesKanbanStore,
  HERMES_KANBAN_T3_ASSIGNEE,
  isHumanSurfaceUserMessage,
  isTerminalKanbanStatus,
  isTrackableAsk,
  kanbanIdempotencyKeyForThread,
  MAX_REVIEW_BOUNCES_PER_CARD,
  priorityForAsk,
  quoteBlock,
  readAskReviewReceipt,
  readHermesKanbanCardById,
  readHermesKanbanCardsByPrefix,
  readHermesKanbanComments,
  readLatestChangesRequestedEvent,
  renderAskCardBody,
  resolveAskReviewScriptPath,
  resolveAsksIntakeStateDir,
  resolveHermesKanbanBinary,
  resolveHermesKanbanHome,
  sanitizeHermesKanbanEnv,
  sha256Hex,
  stripT3InlineCitations,
  threadIdFromAskKey,
  type HermesAskClause,
  type HermesKanbanCardRow,
} from "./hermesKanbanState.ts";

const STATE_FILENAME = "hermes-kanban-bridge.json";
const CLI_TIMEOUT = Duration.seconds(30);
const REVIEW_SWEEP_INTERVAL = Duration.seconds(15);
const MAX_HISTORY_IDS = 50;
const MAX_RECEIPT_IDS = 20;
const SHALLOW_BOUNCE_PREFIX = "hermes-kanban:shallow-bounce:";
const CLOSEOUT_BOUNCE_PREFIX = "hermes-kanban:closeout:";
const REVIEW_FAIL_BOUNCE_PREFIX = "hermes-kanban:review-fail:";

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
  droppedCardIds: Schema.optional(Schema.Array(Schema.String)),
  deliveredReviewReceipts: Schema.Array(Schema.String),
  reviewBounceCount: Schema.Finite,
});
type ThreadBridgeRecord = typeof ThreadBridgeRecord.Type;

const PersistedBridgeState = Schema.Struct({
  version: Schema.Literal(1),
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

const EMPTY_STATE: PersistedBridgeState = { version: 1, threads: {} };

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
  return {
    cardId: card.id,
    board: card.board,
    idempotencyKey: card.idempotencyKey ?? kanbanIdempotencyKeyForThread(threadId),
    lastAskText: card.title,
    lastAskAtMs: (card.createdAt ?? 0) * 1000,
    ingestedMessageIds: [],
    processedRunIds: [],
    shallowBouncedMessageIds: [],
    closeoutBouncedCardIds: [],
    droppedCardIds: [],
    deliveredReviewReceipts: [],
    reviewBounceCount: 0,
  };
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

  yield* Effect.gen(function* () {
    const raw = yield* fs.readFileString(statePath).pipe(Effect.orElseSucceed(() => ""));
    if (!raw.trim()) return;
    const decoded = yield* decodeBridgeState(raw).pipe(Effect.option);
    if (Option.isSome(decoded)) yield* Ref.set(stateRef, decoded.value);
  });

  const persistState = Effect.fn("HermesKanbanService.persistState")(function* (
    next: PersistedBridgeState,
  ) {
    yield* Ref.set(stateRef, next);
    yield* encodeBridgeState(next).pipe(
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
    runCommand(runtime.binary, ["kanban", ...args], runtime.env);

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

  const findLiveOpenCardForThread = (
    kanbanHome: string,
    threadId: string,
    existing: ThreadBridgeRecord | undefined,
  ): { readonly record: ThreadBridgeRecord; readonly card: HermesKanbanCardRow } | null => {
    if (existing?.cardId) {
      const live = readHermesKanbanCardById(kanbanHome, existing.cardId);
      if (live !== null && !isTerminalKanbanStatus(live.status)) {
        return { record: existing, card: live };
      }
    }
    // Recover open ask:t3:<threadId> cards directly from SQLite after server restart before sweep runs.
    const prefix = kanbanIdempotencyKeyForThread(threadId);
    const boardMatches = readHermesKanbanCardsByPrefix(kanbanHome, prefix).filter(
      (candidate) =>
        !isTerminalKanbanStatus(candidate.status) &&
        threadIdFromAskKey(candidate.idempotencyKey) === threadId,
    );
    const recovered = boardMatches[0];
    if (!recovered) return null;
    return {
      record: existing
        ? {
            ...existing,
            cardId: recovered.id,
            board: recovered.board,
            idempotencyKey: recovered.idempotencyKey ?? prefix,
          }
        : recordFromBoardCard(recovered, threadId),
      card: recovered,
    };
  };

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

        const openMatch = findLiveOpenCardForThread(runtime.kanbanHome, message.threadId, existing);
        if (openMatch !== null) {
          if (kind === "question") return;
          const active = openMatch.record;
          const nowMs = yield* Clock.currentTimeMillis;
          const nowSec = Math.floor(nowMs / 1000);
          const textSha = sha256Hex(text);
          const fp = askFingerprint(text);
          const isRepeat =
            fp !== "" &&
            fp === askFingerprint(active.lastAskText) &&
            nowMs - active.lastAskAtMs > ASK_REPEAT_AFTER_MS;

          if (kind === "drop") {
            yield* runKanbanCli(runtime, [
              "--board",
              active.board,
              "comment",
              "--author",
              "kevin",
              "--",
              active.cardId,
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
                key: active.idempotencyKey,
                kind,
                why,
                outcome: "drop",
                card: active.cardId,
                board: active.board,
              },
              nowSec,
            );
            // Journal row with outcome="drop" unlocks ask_core.may_close; archive the card so a fresh ask starts cleanly.
            yield* runKanbanCli(runtime, ["--board", active.board, "archive", active.cardId]).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to archive dropped T3 ask card", {
                  cardId: active.cardId,
                  threadId: message.threadId,
                  cause,
                }),
              ),
            );
          } else if (isRepeat) {
            yield* runKanbanCli(runtime, [
              "--board",
              active.board,
              "comment",
              "--author",
              "ask-intake",
              "--",
              active.cardId,
              `Kevin repeated this verbatim (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}). Priority raised to 9.\n\n${quoteBlock(text)}`,
            ]);
            yield* runKanbanCli(runtime, [
              "--board",
              active.board,
              "edit",
              "--priority",
              "9",
              active.cardId,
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
                key: active.idempotencyKey,
                kind: "ask",
                why: "verbatim repeat in T3 thread",
                outcome: "repeat",
                card: active.cardId,
                board: active.board,
                priority: 9,
              },
              nowSec,
            );
          } else {
            const label = kind === "context" ? "Kevin pasted (context)" : "Kevin follow-up";
            yield* runKanbanCli(runtime, [
              "--board",
              active.board,
              "comment",
              "--author",
              "kevin",
              "--",
              active.cardId,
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
                key: active.idempotencyKey,
                kind,
                why,
                outcome: "comment",
                card: active.cardId,
                board: active.board,
              },
              nowSec,
            );
          }

          yield* persistState({
            ...state,
            threads: {
              ...state.threads,
              [message.threadId]: {
                ...active,
                lastAskText: kind === "ask" ? text : active.lastAskText,
                lastAskAtMs: kind === "ask" ? nowMs : active.lastAskAtMs,
                droppedCardIds:
                  kind === "drop"
                    ? appendBounded(active.droppedCardIds ?? [], active.cardId, MAX_HISTORY_IDS)
                    : (active.droppedCardIds ?? []),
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

        if (kind !== "ask") return;
        const trackableDecision = isTrackableAsk(text);
        if (!trackableDecision.trackable) return;

        const nowMs = yield* Clock.currentTimeMillis;
        const nowSec = Math.floor(nowMs / 1000);
        const textSha = sha256Hex(text);

        // Cross-thread 7-day dedup matching ask_core.open_duplicate.
        const dupCard = findOpenDuplicateAskCard(runtime.kanbanHome, text, nowSec);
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
              [message.threadId]: {
                cardId: dupCard.id,
                board: dupCard.board,
                idempotencyKey:
                  dupCard.idempotencyKey ?? kanbanIdempotencyKeyForThread(message.threadId),
                lastAskText: text,
                lastAskAtMs: nowMs,
                ingestedMessageIds: appendBounded(
                  existing?.ingestedMessageIds ?? [],
                  message.id,
                  MAX_HISTORY_IDS,
                ),
                processedRunIds: existing?.processedRunIds ?? [],
                shallowBouncedMessageIds: existing?.shallowBouncedMessageIds ?? [],
                closeoutBouncedCardIds: existing?.closeoutBouncedCardIds ?? [],
                droppedCardIds: existing?.droppedCardIds ?? [],
                deliveredReviewReceipts: existing?.deliveredReviewReceipts ?? [],
                reviewBounceCount: existing?.reviewBounceCount ?? 0,
              },
            },
          });
          return;
        }

        const cycleId = existing !== undefined ? message.id : undefined;
        const idempotencyKey = kanbanIdempotencyKeyForThread(message.threadId, cycleId);
        const meta = {
          threadId: message.threadId,
          messageId: message.id,
          platform: message.creationSource,
          key: idempotencyKey,
          tsMs: nowMs,
        };
        const initialBody = renderAskCardBody(text, meta, buildAskContract(text));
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
        if (thread.worktreePath) {
          createArgs.push("--workspace", `worktree:${thread.worktreePath}`);
          if (thread.branch) {
            createArgs.push("--branch", thread.branch);
          }
        }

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
        if (created.reused) {
          // Never overwrite an existing card's verbatim quote block on idempotency-key reuse.
          yield* runKanbanCli(runtime, [
            "--board",
            "default",
            "comment",
            "--author",
            "kevin",
            "--",
            cardId,
            `Kevin follow-up (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
          ]);
        } else {
          // Populate default done-checks referencing the new card id so `ask_review.py submit` works immediately.
          const bodyWithChecks = renderAskCardBody(text, meta, buildAskContract(text, cardId));
          yield* runKanbanCli(runtime, [
            "--board",
            "default",
            "edit",
            "--body",
            bodyWithChecks,
            cardId,
          ]).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to write default ask done-checks on T3 Kanban card", {
                cardId,
                threadId: message.threadId,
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
            why: `${why}; ${trackableDecision.why}`,
            outcome: created.reused ? "comment" : "card",
            card: cardId,
            board: "default",
            owner: HERMES_KANBAN_T3_ASSIGNEE,
            priority: priorityForAsk(text),
          },
          nowSec,
        );

        yield* persistState({
          ...state,
          threads: {
            ...state.threads,
            [message.threadId]: {
              cardId,
              board: "default",
              idempotencyKey,
              lastAskText: text,
              lastAskAtMs: nowMs,
              ingestedMessageIds: appendBounded(
                existing?.ingestedMessageIds ?? [],
                message.id,
                MAX_HISTORY_IDS,
              ),
              shallowBouncedMessageIds: existing?.shallowBouncedMessageIds ?? [],
              closeoutBouncedCardIds: existing?.closeoutBouncedCardIds ?? [],
              droppedCardIds: existing?.droppedCardIds ?? [],
              deliveredReviewReceipts: [],
              reviewBounceCount: 0,
            },
          },
        });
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
    return yield* Effect.gen(function* () {
      if (runtime.askReviewScript) {
        yield* runCommand(
          "python3",
          [runtime.askReviewScript, "submit", card.id, "--summary", summary],
          runtime.env,
        );
        return true;
      }
      yield* runKanbanCli(runtime, [
        "--board",
        card.board,
        "request-review",
        "--reviewer",
        "matt",
        "--summary",
        summary,
        card.id,
      ]);
      return true;
    }).pipe(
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
          (candidate) =>
            candidate.id !== run.id &&
            (candidate.status === "queued" || candidate.status === "running"),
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

        // 1. Shallow-exit auto-bounce (human messages only, max 1 per userMessageId).
        if (
          isHuman &&
          runtime.shallowBounceEnabled &&
          !(record?.shallowBouncedMessageIds.includes(run.userMessageId) ?? false)
        ) {
          const decision = detectShallowExit({
            userText: userMessage.text,
            assistantText,
            turnItems: runItems,
            hasPendingRuntimeRequest,
            hasQueuedRuns,
          });
          if (decision.triggered) {
            const openCard = findLiveOpenCardForThread(runtime.kanbanHome, run.threadId, record);
            const activeCardId = openCard?.card.id ?? record?.cardId ?? "";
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
            const nextRecord: ThreadBridgeRecord = record
              ? {
                  ...record,
                  processedRunIds: appendBounded(
                    record.processedRunIds ?? [],
                    run.id,
                    MAX_HISTORY_IDS,
                  ),
                  shallowBouncedMessageIds: appendBounded(
                    record.shallowBouncedMessageIds,
                    run.userMessageId,
                    MAX_HISTORY_IDS,
                  ),
                }
              : {
                  cardId: activeCardId,
                  board: openCard?.card.board ?? "default",
                  idempotencyKey:
                    openCard?.card.idempotencyKey ?? kanbanIdempotencyKeyForThread(run.threadId),
                  lastAskText: stripT3InlineCitations(userMessage.text),
                  lastAskAtMs: nowMs,
                  ingestedMessageIds: [run.userMessageId],
                  processedRunIds: [run.id],
                  shallowBouncedMessageIds: [run.userMessageId],
                  closeoutBouncedCardIds: [],
                  droppedCardIds: [],
                  deliveredReviewReceipts: [],
                  reviewBounceCount: 0,
                };

            yield* persistState({
              ...state,
              threads: {
                ...state.threads,
                [run.threadId]: nextRecord,
              },
            });

            yield* orchestrator.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make(`${SHALLOW_BOUNCE_PREFIX}${run.threadId}:${run.id}`),
              messageId: MessageId.make(`${SHALLOW_BOUNCE_PREFIX}${run.threadId}:${run.id}`),
              threadId: run.threadId,
              text: bounceText,
              attachments: [],
              dispatchMode: { type: "start_immediately" },
              createdBy: "agent",
              creationSource: "server",
            });
            return;
          }
        }

        // 2. Contract closeout / auto-submit loop for open `ready` ask:t3 cards.
        // Only runs after an `ask` message (not already shallow-bounced) or bridge-bounce turn.
        if (isHuman && (record?.shallowBouncedMessageIds.includes(run.userMessageId) ?? false)) {
          return;
        }
        if (isHuman && classifyHumanMessage(userMessage.text).kind !== "ask") {
          return;
        }
        const openMatch = findLiveOpenCardForThread(runtime.kanbanHome, run.threadId, record);
        if (openMatch === null) return;
        const { record: activeRecord, card: liveCard } = openMatch;
        if (liveCard.status !== "ready") return;
        if ((activeRecord.droppedCardIds ?? []).includes(liveCard.id)) return;

        const comments = readHermesKanbanComments(runtime.kanbanHome, liveCard.board, liveCard.id);
        const { total, unverifiedItems } = findUnverifiedContractItems(liveCard.body, comments);
        if (total === 0) return;

        if (unverifiedItems.length === 0) {
          // After a reviewer FAIL bounce, only auto-resubmit when the run actually made edits or ran commands.
          const hasReworkActivity = runItems.some(
            (item) =>
              item.type === "file_change" ||
              (item.type === "checkpoint" &&
                (item.files.length > 0 || (item.filesTotal?.count ?? 0) > 0)) ||
              item.type === "command_execution",
          );
          if (isReviewFailBounce && !hasReworkActivity) return;
          // All contract clauses already carry concrete ITEM <n> DONE evidence or custom checks -> hand to matt.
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
                key: activeRecord.idempotencyKey,
                outcome: "auto-submit",
                card: liveCard.id,
                board: liveCard.board,
                run_id: run.id,
              },
              nowSec,
            );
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

        if (!runtime.closeoutBounceEnabled) return;
        if ((activeRecord.closeoutBouncedCardIds ?? []).includes(liveCard.id)) return;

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
              closeoutBouncedCardIds: appendBounded(
                activeRecord.closeoutBouncedCardIds ?? [],
                liveCard.id,
                MAX_HISTORY_IDS,
              ),
            },
          },
        });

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

        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`${CLOSEOUT_BOUNCE_PREFIX}${run.threadId}:${liveCard.id}`),
          messageId: MessageId.make(`${CLOSEOUT_BOUNCE_PREFIX}${run.threadId}:${liveCard.id}`),
          threadId: run.threadId,
          text: closeoutText,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "server",
        });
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

  const deliverReviewFailure = Effect.fn("HermesKanbanService.deliverReviewFailure")(function* (
    threadId: ThreadId,
    input: {
      readonly card: string;
      readonly reviewer: string;
      readonly problems: ReadonlyArray<string>;
      readonly uniqueTag: string;
      readonly reviewScript: string | null;
    },
  ) {
    const loaded = yield* projections
      .getThreadRecords(threadId, ["runs", "runtimeRequests"])
      .pipe(Effect.orElseSucceed(() => null));
    if (loaded === null) return false;

    const { thread, runs, runtimeRequests } = loaded;
    if (
      thread.deletedAt !== null ||
      thread.archivedAt !== null ||
      thread.settledOverride === "settled" ||
      thread.hermesRun != null ||
      isDelegatedAppThread(thread)
    ) {
      return false;
    }
    if (runs.some((run) => run.status === "running" || run.status === "queued")) return false;
    if (runtimeRequests.some((req) => req.status === "pending")) return false;

    const bulletLines =
      input.problems.length > 0
        ? input.problems.map((problem) => `- ${problem}`).join("\n")
        : "- Reviewer recorded failure without itemized problem strings; inspect the card comments.";

    const reviewScript =
      input.reviewScript ?? "/Users/kvn/workspace/repos/home/tools/ask_review.py";
    const bounceText = [
      `[Hermes Kanban review FAIL: ${input.card} by ${input.reviewer}]`,
      "Independent verification failed on these contract items:",
      bulletLines,
      "",
      `Fix the failing items, verify them against real output, record \`ITEM <n> DONE: <evidence>\`, and re-submit with \`python3 ${reviewScript} submit ${input.card}\`.`,
    ].join("\n");

    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`${REVIEW_FAIL_BOUNCE_PREFIX}${input.card}:${input.uniqueTag}`),
      messageId: MessageId.make(`${REVIEW_FAIL_BOUNCE_PREFIX}${input.card}:${input.uniqueTag}`),
      threadId,
      text: bounceText,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "server",
    });
    return true;
  });

  const syncReviews = mutex.withPermits(1)(
    Effect.gen(function* () {
      const runtime = yield* resolveRuntime;
      if (runtime === null) return;

      let state = yield* Ref.get(stateRef);
      let dirty = false;
      const threads = { ...state.threads };

      // Pick up open `ask:t3:*` cards from Hermes Kanban even if created before this server booted.
      const boardCards = readHermesKanbanCardsByPrefix(
        runtime.kanbanHome,
        `${ASK_KEY_PREFIX}${HERMES_KANBAN_T3_ASSIGNEE}:`,
      );
      for (const card of boardCards) {
        if (isTerminalKanbanStatus(card.status)) continue;
        const resolvedTid = threadIdFromAskKey(card.idempotencyKey);
        if (!resolvedTid) continue;
        if (!threads[resolvedTid]) {
          threads[resolvedTid] = recordFromBoardCard(card, resolvedTid);
          dirty = true;
        }
      }

      for (const [threadIdRaw, record] of Object.entries(threads)) {
        if (!record.cardId || record.reviewBounceCount >= MAX_REVIEW_BOUNCES_PER_CARD) continue;
        if ((record.droppedCardIds ?? []).includes(record.cardId)) continue;
        const card = readHermesKanbanCardById(runtime.kanbanHome, record.cardId);
        if (card === null || isTerminalKanbanStatus(card.status)) continue;
        // Only bounce back to T3 once the reviewer actually reopened the card back onto `t3`.
        if (
          (card.status !== "ready" && card.status !== "todo") ||
          card.assignee !== HERMES_KANBAN_T3_ASSIGNEE
        ) {
          continue;
        }

        // Path 1: ask_review.py check FAIL receipt on disk.
        const receipt = readAskReviewReceipt(runtime.intakeStateDir, record.cardId);
        if (receipt !== null && receipt.verdict === "fail") {
          const receiptKey = `receipt:${receipt.card}:${receipt.at}:${receipt.body_sha}`;
          if (!record.deliveredReviewReceipts.includes(receiptKey)) {
            const dispatched = yield* deliverReviewFailure(ThreadId.make(threadIdRaw), {
              card: receipt.card,
              reviewer: receipt.reviewer,
              problems: receipt.problems,
              uniqueTag: `r-${receipt.at}`,
              reviewScript: runtime.askReviewScript,
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to dispatch Hermes Kanban review-fail bounce", {
                  threadId: threadIdRaw,
                  cardId: record.cardId,
                  cause,
                }).pipe(Effect.as(false)),
              ),
            );
            if (dispatched) {
              threads[threadIdRaw] = {
                ...record,
                deliveredReviewReceipts: appendBounded(
                  record.deliveredReviewReceipts,
                  receiptKey,
                  MAX_RECEIPT_IDS,
                ),
                reviewBounceCount: record.reviewBounceCount + 1,
              };
              dirty = true;
              continue;
            }
          }
        }

        // Path 2: native Hermes `kanban_request_changes` (`sdlc-review`) when reopened to `t3`.
        const changeEvent = readLatestChangesRequestedEvent(
          runtime.kanbanHome,
          card.board,
          record.cardId,
        );
        if (changeEvent !== null) {
          const eventKey = `event:${changeEvent.card}:${changeEvent.eventId}`;
          if (!record.deliveredReviewReceipts.includes(eventKey)) {
            const dispatched = yield* deliverReviewFailure(ThreadId.make(threadIdRaw), {
              card: changeEvent.card,
              reviewer: changeEvent.reviewer,
              problems: [changeEvent.reason],
              uniqueTag: `e-${changeEvent.eventId}`,
              reviewScript: runtime.askReviewScript,
            }).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Failed to dispatch Hermes Kanban changes-requested bounce", {
                  threadId: threadIdRaw,
                  cardId: record.cardId,
                  cause,
                }).pipe(Effect.as(false)),
              ),
            );
            if (dispatched) {
              threads[threadIdRaw] = {
                ...record,
                deliveredReviewReceipts: appendBounded(
                  record.deliveredReviewReceipts,
                  eventKey,
                  MAX_RECEIPT_IDS,
                ),
                reviewBounceCount: record.reviewBounceCount + 1,
              };
              dirty = true;
            }
          }
        }
      }

      if (dirty) {
        state = { version: 1, threads };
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
      yield* forkParked(
        Stream.runForEach(orchestrator.streamDomainEvents, handleEvent).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Hermes Kanban domain-event stream failed", { cause }),
          ),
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
