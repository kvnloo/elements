// @effect-diagnostics nodeBuiltinImport:off
/**
 * Bridges human T3 threads into Hermes Kanban (`ask:t3:<threadId>`, `--assignee t3`), runs the
 * 0ms B3 shallow-exit check, and bounces independent reviewer FAIL receipts back into the thread.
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
  formatAskCardTitle,
  hasLocalHermesKanbanStore,
  HERMES_KANBAN_T3_ASSIGNEE,
  isHumanSurfaceUserMessage,
  isTerminalKanbanStatus,
  kanbanIdempotencyKeyForThread,
  MAX_REVIEW_BOUNCES_PER_CARD,
  priorityForAsk,
  quoteBlock,
  readAskReviewReceipt,
  readHermesKanbanCardById,
  readHermesKanbanCardsByPrefix,
  renderAskCardBody,
  resolveAsksIntakeStateDir,
  resolveHermesKanbanBinary,
  resolveHermesKanbanHome,
  sanitizeHermesKanbanEnv,
  threadIdFromAskKey,
  type HermesAskReviewReceipt,
} from "./hermesKanbanState.ts";

const STATE_FILENAME = "hermes-kanban-bridge.json";
const CLI_TIMEOUT = Duration.seconds(30);
const REVIEW_SWEEP_INTERVAL = Duration.seconds(15);
const MAX_HISTORY_IDS = 50;
const MAX_RECEIPT_IDS = 20;

const ThreadBridgeRecord = Schema.Struct({
  cardId: Schema.String,
  board: Schema.String,
  idempotencyKey: Schema.String,
  lastAskText: Schema.String,
  lastAskAtMs: Schema.Finite,
  ingestedMessageIds: Schema.Array(Schema.String),
  shallowBouncedMessageIds: Schema.Array(Schema.String),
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

function appendBounded(list: ReadonlyArray<string>, value: string, max: number): ReadonlyArray<string> {
  if (list.includes(value)) return list;
  const next = [...list, value];
  return next.length <= max ? next : next.slice(next.length - max);
}

function extractCardId(parsed: unknown): string | null {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const id = (parsed as Record<string, unknown>)["id"];
  return typeof id === "string" && id.trim() !== "" ? id.trim() : null;
}

function parseCreatedCardId(stdout: string): string | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    const id = extractCardId(JSON.parse(trimmed));
    if (id) return id;
  } catch {
    // Fall through if leading log/banner lines preceded the JSON object.
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const id = extractCardId(JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)));
      if (id) return id;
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
      const id = extractCardId(JSON.parse(lines[i]!));
      if (id) return id;
    } catch {
      continue;
    }
  }
  return null;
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
  readonly shallowBounceEnabled: boolean;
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
    const shallowBounceEnabled =
      (mergedEnv["T3_HERMES_KANBAN_SHALLOW_BOUNCE"] ?? "").trim().toLowerCase() !== "off";
    return {
      binary,
      kanbanHome,
      intakeStateDir,
      shallowBounceEnabled,
      env: sanitizeHermesKanbanEnv(mergedEnv, kanbanHome),
    };
  });

  const runKanbanCli = Effect.fn("HermesKanbanService.runKanbanCli")(function* (
    runtime: BridgeRuntime,
    args: ReadonlyArray<string>,
  ) {
    const spawnCommand = yield* resolveSpawnCommand(runtime.binary, ["kanban", ...args], {
      env: runtime.env,
    });
    const result = yield* spawnAndCollect(
      runtime.binary,
      ChildProcess.make(spawnCommand.command, spawnCommand.args, {
        env: runtime.env,
        shell: spawnCommand.shell,
      }),
    ).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.timeout(CLI_TIMEOUT),
    );
    if (result.code !== 0) {
      return yield* new HermesKanbanCliError({
        detail: `hermes kanban ${args[0] ?? ""} exited ${result.code}: ${(result.stderr || result.stdout).trim().slice(-300)}`,
      });
    }
    return result.stdout;
  });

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

  const handleUserMessage = (message: OrchestrationV2ConversationMessage) =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (!isHumanSurfaceUserMessage(message)) return;
        const text = message.text.trim();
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

        const liveCard =
          existing === undefined
            ? null
            : readHermesKanbanCardById(runtime.kanbanHome, existing.cardId);
        const hasOpenCard =
          existing !== undefined && liveCard !== null && !isTerminalKanbanStatus(liveCard.status);

        if (hasOpenCard) {
          if (kind === "question") return;
          const nowMs = yield* Clock.currentTimeMillis;
          const nowSec = Math.floor(nowMs / 1000);
          const fp = askFingerprint(text);
          const isRepeat =
            fp !== "" &&
            fp === askFingerprint(existing.lastAskText) &&
            nowMs - existing.lastAskAtMs > ASK_REPEAT_AFTER_MS;

          if (kind === "drop") {
            yield* runKanbanCli(runtime, [
              "--board",
              existing.board,
              "comment",
              "--author",
              "kevin",
              "--",
              existing.cardId,
              `Kevin: drop it (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
            ]);
            appendAskIntakeJournalRow(
              runtime.intakeStateDir,
              {
                profile: HERMES_KANBAN_T3_ASSIGNEE,
                session_id: message.threadId,
                platform: message.creationSource,
                message_id: message.id,
                key: existing.idempotencyKey,
                kind,
                why,
                outcome: "drop",
                card: existing.cardId,
                board: existing.board,
              },
              nowSec,
            );
          } else if (isRepeat) {
            yield* runKanbanCli(runtime, [
              "--board",
              existing.board,
              "comment",
              "--author",
              "ask-intake",
              "--",
              existing.cardId,
              `Kevin repeated this verbatim (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}). Priority raised to 9.\n\n${quoteBlock(text)}`,
            ]);
            yield* runKanbanCli(runtime, [
              "--board",
              existing.board,
              "edit",
              "--priority",
              "9",
              existing.cardId,
            ]);
            appendAskIntakeJournalRow(
              runtime.intakeStateDir,
              {
                profile: HERMES_KANBAN_T3_ASSIGNEE,
                session_id: message.threadId,
                platform: message.creationSource,
                message_id: message.id,
                key: existing.idempotencyKey,
                kind: "ask",
                why: "verbatim repeat in T3 thread",
                outcome: "repeat",
                card: existing.cardId,
                board: existing.board,
                priority: 9,
              },
              nowSec,
            );
          } else {
            const label = kind === "context" ? "Kevin pasted (context)" : "Kevin follow-up";
            yield* runKanbanCli(runtime, [
              "--board",
              existing.board,
              "comment",
              "--author",
              "kevin",
              "--",
              existing.cardId,
              `${label} (${message.creationSource} to ${HERMES_KANBAN_T3_ASSIGNEE}, verbatim):\n\n${quoteBlock(text)}`,
            ]);
            appendAskIntakeJournalRow(
              runtime.intakeStateDir,
              {
                profile: HERMES_KANBAN_T3_ASSIGNEE,
                session_id: message.threadId,
                platform: message.creationSource,
                message_id: message.id,
                key: existing.idempotencyKey,
                kind,
                why,
                outcome: "comment",
                card: existing.cardId,
                board: existing.board,
              },
              nowSec,
            );
          }

          yield* persistState({
            ...state,
            threads: {
              ...state.threads,
              [message.threadId]: {
                ...existing,
                lastAskText: kind === "ask" ? text : existing.lastAskText,
                lastAskAtMs: kind === "ask" ? nowMs : existing.lastAskAtMs,
                ingestedMessageIds: appendBounded(
                  existing.ingestedMessageIds,
                  message.id,
                  MAX_HISTORY_IDS,
                ),
              },
            },
          });
          return;
        }

        if (kind !== "ask") return;

        const nowMs = yield* Clock.currentTimeMillis;
        const nowSec = Math.floor(nowMs / 1000);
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

        const cardId = yield* withTempBodyFile(initialBody, (tmpPath) =>
          runKanbanCli(runtime, [
            ...createArgs,
            "--body-file",
            tmpPath,
            "--json",
            "--",
            formatAskCardTitle(text),
          ]).pipe(Effect.map(parseCreatedCardId)),
        );
        if (cardId === null) return;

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

        appendAskIntakeJournalRow(
          runtime.intakeStateDir,
          {
            profile: HERMES_KANBAN_T3_ASSIGNEE,
            session_id: message.threadId,
            platform: message.creationSource,
            message_id: message.id,
            key: idempotencyKey,
            kind,
            why,
            outcome: "card",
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

  const handleRunCompleted = (run: OrchestrationV2Run) =>
    mutex.withPermits(1)(
      Effect.gen(function* () {
        if (run.status !== "completed") return;
        const runtime = yield* resolveRuntime;
        if (runtime === null || !runtime.shallowBounceEnabled) return;

        const state = yield* Ref.get(stateRef);
        const record = state.threads[run.threadId];
        if (record?.shallowBouncedMessageIds.includes(run.userMessageId)) return;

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
        if (userMessage === undefined || !isHumanSurfaceUserMessage(userMessage)) return;

        const hasQueuedRuns = runs.some(
          (candidate) =>
            candidate.id !== run.id &&
            (candidate.status === "queued" || candidate.status === "running"),
        );
        const hasPendingRuntimeRequest = runtimeRequests.some((req) => req.status === "pending");
        const runItems = turnItems.filter((item) => item.runId === run.id);
        const assistantText = runItems
          .filter((item) => item.type === "assistant_message")
          .map((item) => item.text)
          .join("\n");

        const decision = detectShallowExit({
          userText: userMessage.text,
          assistantText,
          turnItems: runItems,
          hasPendingRuntimeRequest,
          hasQueuedRuns,
        });
        if (!decision.triggered) return;

        const cardNote = record?.cardId ? ` (Hermes Kanban card ${record.cardId})` : "";
        const bounceText = [
          `[Hermes Kanban shallow-exit check${cardNote}]`,
          `The previous run ended with 0 file edits (${decision.reason}) on an explicit change request.`,
          "Execute the requested change directly and verify against the real artifact instead of pausing or summarizing. Stop only for a genuine owner gate (destructive delete, public post, spend, or live shared-service restart).",
        ].join("\n");

        const nowMs = yield* Clock.currentTimeMillis;
        const nextRecord: ThreadBridgeRecord = record
          ? {
              ...record,
              shallowBouncedMessageIds: appendBounded(
                record.shallowBouncedMessageIds,
                run.userMessageId,
                MAX_HISTORY_IDS,
              ),
            }
          : {
              cardId: "",
              board: "default",
              idempotencyKey: kanbanIdempotencyKeyForThread(run.threadId),
              lastAskText: userMessage.text,
              lastAskAtMs: nowMs,
              ingestedMessageIds: [run.userMessageId],
              shallowBouncedMessageIds: [run.userMessageId],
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
          commandId: CommandId.make(`hermes-kanban:shallow-bounce:${run.threadId}:${run.id}`),
          messageId: MessageId.make(`hermes-kanban:shallow-bounce:${run.threadId}:${run.id}`),
          threadId: run.threadId,
          text: bounceText,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "server",
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Hermes Kanban shallow-exit check failed", {
            threadId: run.threadId,
            runId: run.id,
            cause,
          }),
        ),
      ),
    );

  const deliverReviewFailure = Effect.fn("HermesKanbanService.deliverReviewFailure")(function* (
    threadId: ThreadId,
    receipt: HermesAskReviewReceipt,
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
      receipt.problems.length > 0
        ? receipt.problems.map((problem) => `- ${problem}`).join("\n")
        : "- Reviewer recorded verdict=fail without itemized problem strings; inspect the card comments.";

    const bounceText = [
      `[Hermes Kanban review FAIL: ${receipt.card} by ${receipt.reviewer}]`,
      "Independent verification failed on these contract items:",
      bulletLines,
      "",
      `Fix the failing items, verify them against real output, record \`ITEM <n> DONE: <evidence>\`, and re-submit with \`python3 tools/ask_review.py submit ${receipt.card}\`.`,
    ].join("\n");

    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`hermes-kanban:review-fail:${receipt.card}:${receipt.at}`),
      messageId: MessageId.make(`hermes-kanban:review-fail:${receipt.card}:${receipt.at}`),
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
          threads[resolvedTid] = {
            cardId: card.id,
            board: card.board,
            idempotencyKey: card.idempotencyKey ?? kanbanIdempotencyKeyForThread(resolvedTid),
            lastAskText: card.title,
            lastAskAtMs: (card.createdAt ?? 0) * 1000,
            ingestedMessageIds: [],
            shallowBouncedMessageIds: [],
            deliveredReviewReceipts: [],
            reviewBounceCount: 0,
          };
          dirty = true;
        }
      }

      for (const [threadIdRaw, record] of Object.entries(threads)) {
        if (!record.cardId || record.reviewBounceCount >= MAX_REVIEW_BOUNCES_PER_CARD) continue;
        const card = readHermesKanbanCardById(runtime.kanbanHome, record.cardId);
        if (card === null || isTerminalKanbanStatus(card.status)) continue;

        const receipt = readAskReviewReceipt(runtime.intakeStateDir, record.cardId);
        if (receipt === null || receipt.verdict !== "fail") continue;

        const receiptKey = `${receipt.card}:${receipt.at}:${receipt.body_sha}`;
        if (record.deliveredReviewReceipts.includes(receiptKey)) continue;

        const dispatched = yield* deliverReviewFailure(
          ThreadId.make(threadIdRaw),
          receipt,
        ).pipe(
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
        syncReviews.pipe(
          Effect.repeat(Schedule.spaced(REVIEW_SWEEP_INTERVAL)),
          Effect.asVoid,
        ),
      );
    },
  );

  return HermesKanbanService.of({ start, syncReviews, handleEvent });
});

export const layer = Layer.effect(HermesKanbanService, make);
