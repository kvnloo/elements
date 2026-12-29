import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import { historyResponseItems } from "@t3tools/provider-core/server/handoffBudget";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  ClaudeBackgroundWorkBlocksQueryReplacementError,
  ClaudeProviderCapabilities,
} from "./Adapters/ClaudeAdapter.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { CLAUDE_MODEL_SELECTION, CODEX_MODEL_SELECTION } from "../../testkit/fixtures/shared.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const CODEX_DRIVER = ProviderDriverKind.make("codex");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

interface CapturedTurn {
  readonly driver: ProviderDriverKind;
  readonly threadId: ThreadId | null;
  readonly providerThreadId: ProviderThreadId;
  readonly nativeThreadId: string | null;
  readonly runOrdinal: number;
  readonly text: string;
}

interface CapturedInjection {
  readonly driver: ProviderDriverKind;
  readonly threadId: ThreadId | null;
  readonly providerThreadId: ProviderThreadId;
  readonly nativeThreadId: string | null;
  readonly items: ReadonlyArray<unknown>;
}

interface HoldSpec {
  readonly started: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

const countOccurrences = (haystack: string, needle: string): number =>
  needle === "" ? 0 : haystack.split(needle).length - 1;

function makeAdversarialAdapter(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly capabilities: OrchestrationV2ProviderCapabilities;
  readonly modelSelection: ModelSelection;
  readonly capturedTurns: Ref.Ref<ReadonlyArray<CapturedTurn>>;
  readonly capturedInjections?: Ref.Ref<ReadonlyArray<CapturedInjection>>;
  readonly holdsByOrdinal?: ReadonlyMap<number, HoldSpec>;
  readonly cancelledRunOrdinals?: ReadonlySet<number>;
  readonly promptDroppedRunOrdinals?: ReadonlySet<number>;
  readonly failedRunOrdinals?: ReadonlySet<number>;
  readonly failStartOnce?: Ref.Ref<boolean>;
  readonly refuseStarts?: Ref.Ref<number>;
  readonly failResumeOnce?: Ref.Ref<boolean>;
  readonly declineSteers?: boolean;
  readonly rollback?: "truncates" | "replaces_native_thread";
  readonly supportNativeFork?: boolean;
}): ProviderAdapter.ProviderAdapter["Service"] {
  const unimpl = (detail: string) =>
    Effect.fail(new ProviderAdapter.ProviderAdapterProtocolError({ driver: input.driver, detail }));
  let generation = 0;

  return {
    instanceId: input.instanceId,
    driver: input.driver,
    getCapabilities: () => Effect.succeed(input.capabilities),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        const events = yield* PubSub.unbounded<ProviderAdapter.ProviderAdapterEvent>();
        const interruptedTurns = yield* Ref.make<ReadonlySet<string>>(new Set());
        const activeHolds = yield* Ref.make<ReadonlyMap<string, HoldSpec>>(new Map());
        const now = yield* DateTime.now;
        const providerSession: OrchestrationV2ProviderSession = {
          id: sessionInput.providerSessionId,
          driver: input.driver,
          providerInstanceId: input.instanceId,
          status: "ready",
          cwd: sessionInput.runtimePolicy.cwd ?? process.cwd(),
          model: input.modelSelection.model,
          capabilities: input.capabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        };
        const runtime: ProviderAdapter.ProviderAdapterSessionRuntime = {
          instanceId: input.instanceId,
          driver: input.driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession,
          events: Stream.fromPubSub(events),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              const createdAt = yield* DateTime.now;
              generation += 1;
              const nativeId = `${input.driver}:${threadInput.threadId}:g${generation}`;
              return {
                id: ProviderThreadId.make(`provider-thread:${nativeId}`),
                driver: input.driver,
                providerInstanceId: input.instanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver: input.driver,
                  nativeId,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                contextUsage: null,
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) =>
            Effect.gen(function* () {
              if (
                input.failResumeOnce !== undefined &&
                (yield* Ref.getAndSet(input.failResumeOnce, false))
              ) {
                return yield* unimpl("simulated native resume failure");
              }
              return providerThread;
            }),
          ...(input.capturedInjections === undefined
            ? {}
            : {
                injectHistory: (history) =>
                  Ref.update(input.capturedInjections!, (prev) => [
                    ...prev,
                    {
                      driver: input.driver,
                      threadId: history.providerThread.appThreadId,
                      providerThreadId: history.providerThread.id,
                      nativeThreadId: history.providerThread.nativeThreadRef?.nativeId ?? null,
                      items: historyResponseItems(history.messages, history.context),
                    },
                  ]).pipe(Effect.as(true)),
              }),
          compactThread: (turnInput) => runtime.startTurn(turnInput),
          startTurn: (turnInput) =>
            Effect.gen(function* () {
              if (
                input.failStartOnce !== undefined &&
                (yield* Ref.getAndSet(input.failStartOnce, false))
              ) {
                return yield* unimpl("simulated turn start failure");
              }
              if (
                input.refuseStarts !== undefined &&
                (yield* Ref.getAndUpdate(input.refuseStarts, (left) => Math.max(0, left - 1))) > 0
              ) {
                return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                  driver: input.driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  runId: turnInput.runId,
                  cause: new ClaudeBackgroundWorkBlocksQueryReplacementError(),
                });
              }
              yield* Effect.yieldNow;
              yield* Ref.update(input.capturedTurns, (turns) => [
                ...turns,
                {
                  driver: input.driver,
                  threadId: turnInput.threadId,
                  providerThreadId: turnInput.providerThread.id,
                  nativeThreadId: turnInput.providerThread.nativeThreadRef?.nativeId ?? null,
                  runOrdinal: turnInput.runOrdinal,
                  text: turnInput.message.text,
                },
              ]);
              const providerTurnId = ProviderTurnId.make(
                `provider-turn:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}:${turnInput.attemptId}`,
              );
              const hold = input.holdsByOrdinal?.get(turnInput.runOrdinal);
              const emitTerminal = Effect.fn("AdversarialAdapter.emitTerminal")(function* (
                forcedInterrupted: boolean,
              ) {
                const eventTime = yield* DateTime.now;
                const terminalStatus = forcedInterrupted
                  ? ("interrupted" as const)
                  : input.failedRunOrdinals?.has(turnInput.runOrdinal)
                    ? ("failed" as const)
                    : input.cancelledRunOrdinals?.has(turnInput.runOrdinal)
                      ? ("cancelled" as const)
                      : ("completed" as const);
                const promptDropped = input.promptDroppedRunOrdinals?.has(turnInput.runOrdinal);
                yield* PubSub.publish(events, {
                  type: "provider_turn.updated",
                  driver: input.driver,
                  providerTurn: {
                    id: providerTurnId,
                    providerThreadId: turnInput.providerThread.id,
                    nodeId: turnInput.rootNodeId,
                    runAttemptId: turnInput.attemptId,
                    nativeTurnRef: {
                      driver: input.driver,
                      nativeId: `native-turn:${turnInput.threadId}:${turnInput.runOrdinal}:${turnInput.attemptId}`,
                      strength: "strong",
                    },
                    ordinal: turnInput.runOrdinal,
                    status: terminalStatus,
                    startedAt: eventTime,
                    completedAt: eventTime,
                    ...(promptDropped ? { promptDropped: true as const } : {}),
                  },
                });
                if (!forcedInterrupted) {
                  yield* PubSub.publish(events, {
                    type: "turn_item.updated",
                    driver: input.driver,
                    turnItem: {
                      id: TurnItemId.make(
                        `turn-item:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}:${turnInput.attemptId}:assistant`,
                      ),
                      threadId: turnInput.threadId,
                      runId: turnInput.runId,
                      nodeId: turnInput.rootNodeId,
                      providerThreadId: turnInput.providerThread.id,
                      providerTurnId,
                      nativeItemRef: null,
                      parentItemId: null,
                      ordinal: turnInput.runOrdinal * 100 + 2,
                      status: terminalStatus,
                      title: null,
                      startedAt: eventTime,
                      completedAt: eventTime,
                      updatedAt: eventTime,
                      type: "assistant_message",
                      messageId: MessageId.make(
                        `assistant:${input.driver}:${turnInput.threadId}:${turnInput.runOrdinal}:${turnInput.attemptId}`,
                      ),
                      text: `Reply ${turnInput.runOrdinal} from ${input.driver}`,
                      streaming: false,
                    },
                  });
                }
                yield* PubSub.publish(events, {
                  type: "turn.terminal",
                  driver: input.driver,
                  providerThreadId: turnInput.providerThread.id,
                  providerTurnId,
                  runOrdinal: turnInput.runOrdinal,
                  ...(terminalStatus === "failed"
                    ? {
                        status: terminalStatus,
                        failureItemOrdinal: turnInput.runOrdinal * 100 + 3,
                        failure: makeProviderFailure({
                          message: "Simulated provider turn failure.",
                          code: "simulated_failure",
                          class: "provider_error",
                        }),
                      }
                    : { status: terminalStatus, failure: null }),
                  threadDisposition: "reusable",
                  ...(promptDropped ? { promptDropped: true as const } : {}),
                });
              });
              if (hold !== undefined) {
                const startTime = yield* DateTime.now;
                // Publish running provider turn so active steering / restart_active routes immediately.
                yield* PubSub.publish(events, {
                  type: "provider_turn.updated",
                  driver: input.driver,
                  providerTurn: {
                    id: providerTurnId,
                    providerThreadId: turnInput.providerThread.id,
                    nodeId: turnInput.rootNodeId,
                    runAttemptId: turnInput.attemptId,
                    nativeTurnRef: {
                      driver: input.driver,
                      nativeId: `native-turn:${turnInput.threadId}:${turnInput.runOrdinal}:${turnInput.attemptId}`,
                      strength: "strong",
                    },
                    ordinal: turnInput.runOrdinal,
                    status: "running",
                    startedAt: startTime,
                    completedAt: null,
                  },
                });
                yield* Ref.update(activeHolds, (map) => new Map([...map, [providerTurnId, hold]]));
                yield* Deferred.succeed(hold.started, undefined);
                yield* Effect.forkDetach(
                  Effect.gen(function* () {
                    yield* Deferred.await(hold.release);
                    const wasInterrupted = (yield* Ref.get(interruptedTurns)).has(providerTurnId);
                    yield* emitTerminal(wasInterrupted);
                  }),
                );
                return;
              }
              yield* Effect.forkDetach(
                Effect.gen(function* () {
                  // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the fake provider finishes a turn later, as a real one does.
                  yield* Effect.sleep("5 millis");
                  yield* emitTerminal(false);
                }),
              );
            }),
          steerTurn: (steerInput) =>
            input.declineSteers
              ? Effect.fail(
                  new ProviderAdapter.ProviderAdapterSteerDeclinedError({
                    driver: input.driver,
                    providerThreadId: steerInput.providerThread.id,
                    providerTurnId: steerInput.providerTurnId,
                  }),
                )
              : Effect.void,
          interruptTurn: ({ providerTurnId }) =>
            Effect.gen(function* () {
              yield* Ref.update(interruptedTurns, (set) => new Set([...set, providerTurnId]));
              const hold = (yield* Ref.get(activeHolds)).get(providerTurnId);
              if (hold !== undefined) {
                yield* Deferred.succeed(hold.release, undefined);
              }
            }),
          respondToRuntimeRequest: () => Effect.void,
          forkThread: ({ sourceProviderThread, targetThreadId }) =>
            input.supportNativeFork
              ? DateTime.now.pipe(
                  Effect.map((now) => ({
                    ...sourceProviderThread,
                    appThreadId: targetThreadId,
                    nativeThreadRef: {
                      driver: input.driver,
                      nativeId: `native-fork:${input.driver}:${targetThreadId}:g${++generation}`,
                      strength: "strong" as const,
                    },
                    updatedAt: now,
                  })),
                )
              : unimpl("fork unused"),
          rollbackThread: ({ providerThread }) =>
            input.rollback === undefined
              ? unimpl("rollback unused")
              : Effect.succeed({
                  providerThread:
                    input.rollback === "truncates" || providerThread.nativeThreadRef === null
                      ? providerThread
                      : {
                          ...providerThread,
                          nativeThreadRef: {
                            ...providerThread.nativeThreadRef,
                            nativeId: `${providerThread.nativeThreadRef.nativeId}:after-rollback:${++generation}`,
                          },
                          nativeConversationHeadRef: null,
                        },
                  providerTurns: [],
                  messages: [],
                  runtimeRequests: [],
                }),
          readThreadSnapshot: () => unimpl("snapshot unused"),
        };
        return runtime;
      }),
  };
}

const waitForIdle = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  worker: EffectWorker.OrchestrationEffectWorkerV2["Service"],
  threadId: ThreadId,
) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const isIdle = (projection: OrchestrationV2ThreadProjection) =>
      projection.runs.every(
        (run) => !["preparing", "queued", "starting", "running", "waiting"].includes(run.status),
      );
    const afterSequence = yield* eventSink.latestSequence();
    const current = yield* orchestrator.getThreadProjection(threadId);
    if (!isIdle(current)) {
      yield* eventSink.stream({ afterSequence }).pipe(
        Stream.mapEffect(() => orchestrator.getThreadProjection(threadId)),
        Stream.filter(isIdle),
        Stream.take(1),
        Stream.runDrain,
      );
    }
    yield* worker.drain();
    return yield* orchestrator.getThreadProjection(threadId);
  });

const waitForRunningProviderTurn = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  threadId: ThreadId,
  runId: RunId,
) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const isRunning = (projection: OrchestrationV2ThreadProjection) => {
      const run = projection.runs.find((r) => r.id === runId);
      return (
        run !== undefined &&
        run.status === "running" &&
        projection.providerTurns.some(
          (t) => t.runAttemptId === run.activeAttemptId && t.status === "running",
        )
      );
    };
    const afterSequence = yield* eventSink.latestSequence();
    const current = yield* orchestrator.getThreadProjection(threadId);
    if (!isRunning(current)) {
      yield* eventSink.stream({ afterSequence }).pipe(
        Stream.mapEffect(() => orchestrator.getThreadProjection(threadId)),
        Stream.filter(isRunning),
        Stream.take(1),
        Stream.runDrain,
      );
    }
    return yield* orchestrator.getThreadProjection(threadId);
  });

const rollbackToRunOrdinal = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  worker: EffectWorker.OrchestrationEffectWorkerV2["Service"],
  threadId: ThreadId,
  keepOrdinal: number,
  rolledBackOrdinal: number,
  commandKey: string,
) =>
  Effect.gen(function* () {
    const before = yield* orchestrator.getThreadProjection(threadId);
    const checkpoint = before.checkpoints.find(
      (cp) => (cp.appRunOrdinal ?? 0) === keepOrdinal && cp.status === "ready",
    );
    if (checkpoint === undefined) {
      return yield* Effect.die(
        `Expected ready checkpoint for ordinal ${keepOrdinal} in thread ${threadId}`,
      );
    }
    const outbox = yield* EffectOutbox.EffectOutboxV2;
    const commandId = CommandId.make(`cmd:rollback:${commandKey}`);
    yield* orchestrator.dispatch({
      type: "checkpoint.rollback",
      commandId,
      threadId,
      scopeId: checkpoint.scopeId,
      checkpointId: checkpoint.id,
      restoreFiles: false,
    });
    yield* orchestrator.streamStoredEvents.pipe(
      Stream.filter(
        ({ event }) =>
          (event.type === "run.updated" &&
            event.payload.ordinal === rolledBackOrdinal &&
            event.payload.status === "rolled_back") ||
          (event.type === "thread.metadata-updated" && event.payload.rollbackFailure != null),
      ),
      Stream.runHead,
    );
    yield* worker.drain();
    // oxlint-disable-next-line t3code/no-polling-loop-in-tests -- EffectWorker settles the rollback outbox row after run.updated with no subsequent event.
    for (let attempt = 0; attempt < 200; attempt++) {
      const effects = yield* outbox.listByCommandId(commandId);
      if (effects.every((effect) => effect.status !== "pending" && effect.status !== "running")) {
        break;
      }
      yield* worker.drain();
      yield* Effect.yieldNow;
    }
    const after = yield* orchestrator.getThreadProjection(threadId);
    assert.equal(
      after.runs.find((r) => r.ordinal === rolledBackOrdinal)?.status,
      "rolled_back",
      `Run ${rolledBackOrdinal} must be marked rolled_back`,
    );
    return after;
  });

const appendUnitemizedMessage = (input: {
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly messageId: MessageId;
  readonly text: string;
}) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const msg: OrchestrationV2ConversationMessage = {
      id: input.messageId,
      threadId: input.threadId,
      runId: input.runId,
      nodeId: null,
      role: "user",
      createdBy: "user",
      creationSource: "web",
      text: input.text,
      attachments: [],
      streaming: false,
      createdAt: now,
      updatedAt: now,
    };
    yield* sink.write({
      events: [
        {
          id: EventId.make(`evt:unitemized:${input.messageId}`),
          type: "message.updated",
          threadId: input.threadId,
          ...(input.runId === null ? {} : { runId: input.runId }),
          occurredAt: now,
          payload: msg,
        },
      ],
    });
  });

const serializeDriverInputs = (
  turns: ReadonlyArray<CapturedTurn>,
  injections: ReadonlyArray<CapturedInjection>,
  driver: ProviderDriverKind,
  threadId?: ThreadId,
) =>
  Effect.gen(function* () {
    const matchingTurns = turns.filter(
      (t) => t.driver === driver && (threadId === undefined || t.threadId === threadId),
    );
    const matchingInjections = injections.filter(
      (inj) => inj.driver === driver && (threadId === undefined || inj.threadId === threadId),
    );
    const injJson = yield* encodeJson(matchingInjections.map((i) => i.items));
    const turnText = matchingTurns.map((t) => t.text).join("\n---\n");
    return `${injJson}\n===\n${turnText}`;
  });

const makeTwoProviderLayer = (input: {
  readonly name: string;
  readonly cwd: string;
  readonly codexAdapter: ProviderAdapter.ProviderAdapter["Service"];
  readonly claudeAdapter: ProviderAdapter.ProviderAdapter["Service"];
}) =>
  ProviderReplayHarness.layerWithRegistry(
    {
      name: input.name,
      runtimePolicyOverride: {
        cwd: input.cwd,
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly" },
      },
    },
    ProviderAdapterRegistry.layerFromAdapters([input.codexAdapter, input.claudeAdapter]),
  );

describe("Adversarial model-switch handoff verification (213)", () => {
  it.live(
    "1. steer with model switch (restartHandoff) must not leak rolled-back run messages",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-1-steer-rollback");
        const threadId = ThreadId.make("thread:adv-1");
        const projectId = ProjectId.make("project:adv-1");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const hold3: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-1-steer-rollback",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[3, hold3]]),
            rollback: "truncates",
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv1:create"),
            threadId,
            projectId,
            title: "Steer switch after rollback",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          // Run 1 (kept)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv1:m1"),
            threadId,
            messageId: MessageId.make("adv1:msg1"),
            text: "ADV1_R1_KEPT_ASK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 2 (will be rolled back)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv1:m2"),
            threadId,
            messageId: MessageId.make("adv1:msg2"),
            text: "ADV1_R2_ROLLED_BACK_ASK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Roll back Run 2 -> keep Run 1
          yield* rollbackToRunOrdinal(orchestrator, worker, threadId, 1, 2, "adv1");

          // Run 3 starts on Codex and holds
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv1:m3"),
            threadId,
            messageId: MessageId.make("adv1:msg3"),
            text: "ADV1_R3_ACTIVE_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(hold3.started);
          const projActive = yield* waitForRunningProviderTurn(
            orchestrator,
            threadId,
            (yield* orchestrator.getThreadProjection(threadId)).runs.find((r) => r.ordinal === 3)!
              .id,
          );
          const run3 = projActive.runs.find((r) => r.ordinal === 3)!;

          // Steer Run 3 with model switch to Claude
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv1:steer3"),
            threadId,
            messageId: MessageId.make("adv1:msg3-steer"),
            text: "ADV1_R3_STEER_TO_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "steer_active", targetRunId: run3.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
          );
          assert.equal(countOccurrences(claudePayload, "ADV1_R1_KEPT_ASK"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV1_R3_ACTIVE_CODEX"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV1_R3_STEER_TO_CLAUDE"), 1);
          assert.equal(
            countOccurrences(claudePayload, "ADV1_R2_ROLLED_BACK_ASK"),
            0,
            "Rolled-back Run 2 leaked into Claude via steer-switch restartHandoff",
          );
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "2. steer with model switch (restartHandoff) after /clear + post-clear rollback excludes both pre-clear and rolled-back runs",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-2-steer-clear-rollback");
        const threadId = ThreadId.make("thread:adv-2");
        const projectId = ProjectId.make("project:adv-2");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const hold4: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-2-steer-clear-rollback",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[4, hold4]]),
            rollback: "truncates",
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv2:create"),
            threadId,
            projectId,
            title: "Steer switch after /clear + rollback",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv2:m1"),
            threadId,
            messageId: MessageId.make("adv2:msg1"),
            text: "ADV2_R1_BEFORE_CLEAR",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv2:m2"),
            threadId,
            messageId: MessageId.make("adv2:msg2"),
            text: "ADV2_R2_AFTER_CLEAR_KEEP",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            freshContext: true,
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv2:m3"),
            threadId,
            messageId: MessageId.make("adv2:msg3"),
            text: "ADV2_R3_POST_CLEAR_ROLLED_BACK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          yield* rollbackToRunOrdinal(orchestrator, worker, threadId, 2, 3, "adv2");

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv2:m4"),
            threadId,
            messageId: MessageId.make("adv2:msg4"),
            text: "ADV2_R4_ACTIVE_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(hold4.started);
          const run4Id = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
            (r) => r.ordinal === 4,
          )!.id;
          yield* waitForRunningProviderTurn(orchestrator, threadId, run4Id);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv2:steer4"),
            threadId,
            messageId: MessageId.make("adv2:msg4-steer"),
            text: "ADV2_R4_STEER_TO_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "steer_active", targetRunId: run4Id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
          );
          assert.equal(countOccurrences(claudePayload, "ADV2_R1_BEFORE_CLEAR"), 0);
          assert.equal(
            countOccurrences(claudePayload, "ADV2_R3_POST_CLEAR_ROLLED_BACK"),
            0,
            "Post-/clear rolled-back Run 3 leaked into Claude via steer-switch restartHandoff",
          );
          assert.equal(countOccurrences(claudePayload, "ADV2_R2_AFTER_CLEAR_KEEP"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV2_R4_ACTIVE_CODEX"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV2_R4_STEER_TO_CLAUDE"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "3. steer with model switch (restartHandoff) on a natively forked thread preserves inherited ancestor messages",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-3-steer-fork");
        const parentId = ThreadId.make("thread:adv-3-parent");
        const childId = ThreadId.make("thread:adv-3-child");
        const projectId = ProjectId.make("project:adv-3");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const holdChild1: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        // The child's first switch to Claude is a steer on its run 3; inherited history must survive it.
        const layer = makeTwoProviderLayer({
          name: "adv-3-steer-fork",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[3, holdChild1]]),
            supportNativeFork: true,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv3:create-parent"),
            threadId: parentId,
            projectId,
            title: "Parent thread",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:p1"),
            threadId: parentId,
            messageId: MessageId.make("adv3:pmsg1"),
            text: "ADV3_PARENT_ORIGIN_ASK_1",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, parentId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:p2"),
            threadId: parentId,
            messageId: MessageId.make("adv3:pmsg2"),
            text: "ADV3_PARENT_ASK_2",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const parentProj = yield* waitForIdle(orchestrator, worker, parentId);
          const parentRun2 = parentProj.runs.find((r) => r.ordinal === 2)!;

          // Native fork to Child on Codex
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make("adv3:fork"),
            sourceThreadId: parentId,
            targetThreadId: childId,
            sourcePoint: { type: "run", runId: parentRun2.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();

          // Child Run 1 & 2 complete on Codex (native fork inherits Parent natively)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:c1"),
            threadId: childId,
            messageId: MessageId.make("adv3:cmsg1"),
            text: "ADV3_CHILD_ASK_1",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:c2"),
            threadId: childId,
            messageId: MessageId.make("adv3:cmsg2"),
            text: "ADV3_CHILD_ASK_2",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          // Child Run 3 starts on Codex and holds; steer-switch to Claude!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:c3"),
            threadId: childId,
            messageId: MessageId.make("adv3:cmsg3"),
            text: "ADV3_CHILD_ACTIVE_3",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(holdChild1.started);
          const childRun3Id = (yield* orchestrator.getThreadProjection(childId)).runs.find(
            (r) => r.ordinal === 3,
          )!.id;
          yield* waitForRunningProviderTurn(orchestrator, childId, childRun3Id);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv3:steer3"),
            threadId: childId,
            messageId: MessageId.make("adv3:cmsg3-steer"),
            text: "ADV3_CHILD_STEER_TO_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "steer_active", targetRunId: childRun3Id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
            childId,
          );
          assert.equal(
            countOccurrences(claudePayload, "ADV3_PARENT_ORIGIN_ASK_1"),
            1,
            "Inherited parent Run 1 was dropped during steer-switch restartHandoff on forked thread",
          );
          assert.equal(
            countOccurrences(claudePayload, "ADV3_PARENT_ASK_2"),
            1,
            "Inherited parent Run 2 was dropped during steer-switch restartHandoff on forked thread",
          );
          assert.equal(countOccurrences(claudePayload, "ADV3_CHILD_ASK_1"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV3_CHILD_ASK_2"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV3_CHILD_ACTIVE_3"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV3_CHILD_STEER_TO_CLAUDE"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "4. steer with model switch BACK to an already-visited provider (Claude -> Codex -> steer back to Claude) must not duplicate Claude's earlier native turn",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-4-steer-back");
        const threadId = ThreadId.make("thread:adv-4");
        const projectId = ProjectId.make("project:adv-4");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const hold2: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-4-steer-back",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[2, hold2]]),
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv4:create"),
            threadId,
            projectId,
            title: "Steer back to visited provider",
            modelSelection: CLAUDE_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          // Run 1 on Claude (Claude sees this natively!)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv4:m1"),
            threadId,
            messageId: MessageId.make("adv4:msg1"),
            text: "ADV4_CLAUDE_NATIVE_R1",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 2 switches to Codex and holds
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv4:m2"),
            threadId,
            messageId: MessageId.make("adv4:msg2"),
            text: "ADV4_CODEX_ACTIVE_R2",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(hold2.started);
          const run2Id = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
            (r) => r.ordinal === 2,
          )!.id;
          yield* waitForRunningProviderTurn(orchestrator, threadId, run2Id);

          // Steer Run 2 BACK to Claude!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv4:steer2"),
            threadId,
            messageId: MessageId.make("adv4:msg2-steer"),
            text: "ADV4_STEER_BACK_TO_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "steer_active", targetRunId: run2Id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudeTurns = (yield* Ref.get(capturedTurns)).filter(
            (t) => t.driver === CLAUDE_DRIVER,
          );
          // Verify Claude reused the same native thread and received R1 once across its lifetime.
          assert.equal(claudeTurns.length, 2);
          const allClaudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
          );
          assert.equal(
            countOccurrences(allClaudePayload, "ADV4_CLAUDE_NATIVE_R1"),
            1,
            "Claude received its own Run 1 a second time via restartHandoff when steering back",
          );
          assert.equal(countOccurrences(allClaudePayload, "ADV4_CODEX_ACTIVE_R2"), 1);
          assert.equal(countOccurrences(allClaudePayload, "ADV4_STEER_BACK_TO_CLAUDE"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "5. queued-message.promote-to-steer across model switch on forked thread preserves ancestor ask and excludes cancelled queued sibling",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-5-promote-to-steer-fork");
        const parentId = ThreadId.make("thread:adv-5-parent");
        const childId = ThreadId.make("thread:adv-5-child");
        const projectId = ProjectId.make("project:adv-5");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const holdChild2: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-5-promote-to-steer-fork",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[2, holdChild2]]),
            supportNativeFork: true,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv5:create-parent"),
            threadId: parentId,
            projectId,
            title: "Parent for promote-to-steer",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv5:p1"),
            threadId: parentId,
            messageId: MessageId.make("adv5:pmsg1"),
            text: "ADV5_PARENT_ORIGIN_ASK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const parentProj = yield* waitForIdle(orchestrator, worker, parentId);
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make("adv5:fork"),
            sourceThreadId: parentId,
            targetThreadId: childId,
            sourcePoint: { type: "run", runId: parentProj.runs[0]!.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv5:c1"),
            threadId: childId,
            messageId: MessageId.make("adv5:cmsg1"),
            text: "ADV5_CHILD_R1_DONE",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          // Child Run 2 holds on Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv5:c2"),
            threadId: childId,
            messageId: MessageId.make("adv5:cmsg2"),
            text: "ADV5_CHILD_R2_ACTIVE",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(holdChild2.started);
          const childRun2Id = (yield* orchestrator.getThreadProjection(childId)).runs.find(
            (r) => r.ordinal === 2,
          )!.id;
          yield* waitForRunningProviderTurn(orchestrator, childId, childRun2Id);

          // Queue Run 3 (Claude) and Run 4 (Codex), cancel Run 4, promote Run 3 to steer Run 2!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv5:q3"),
            threadId: childId,
            messageId: MessageId.make("adv5:cmsg3"),
            text: "ADV5_PROMOTED_STEER_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv5:q4"),
            threadId: childId,
            messageId: MessageId.make("adv5:cmsg4"),
            text: "ADV5_CANCELLED_QUEUED_SIBLING",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          const queuedProj = yield* orchestrator.getThreadProjection(childId);
          const run3 = queuedProj.runs.find((r) => r.ordinal === 3)!;
          const run4 = queuedProj.runs.find((r) => r.ordinal === 4)!;

          yield* orchestrator.dispatch({
            type: "queued-run.cancel",
            commandId: CommandId.make("adv5:cancel4"),
            threadId: childId,
            runId: run4.id,
          });
          yield* orchestrator.dispatch({
            type: "queued-message.promote-to-steer",
            commandId: CommandId.make("adv5:promote3"),
            threadId: childId,
            queuedRunId: run3.id,
            targetRunId: childRun2Id,
          });
          yield* waitForIdle(orchestrator, worker, childId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
            childId,
          );
          assert.equal(
            countOccurrences(claudePayload, "ADV5_PARENT_ORIGIN_ASK"),
            1,
            "Parent ask was dropped during promote-to-steer model switch",
          );
          assert.equal(countOccurrences(claudePayload, "ADV5_CHILD_R1_DONE"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV5_CHILD_R2_ACTIVE"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV5_PROMOTED_STEER_CLAUDE"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV5_CANCELLED_QUEUED_SIBLING"), 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "6. started-then-cancelled runs (prompt-kept and prompt-dropped) survive model switch and same-provider retry exactly once",
    () =>
      Effect.gen(function* () {
        // Part A: prompt-kept started-then-cancelled run on Codex -> Claude -> Codex
        const cwdA = yield* checkpointWorkspace("adv-6a-started-cancelled-kept");
        const threadA = ThreadId.make("thread:adv-6a");
        const turnsA = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const injA = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const layerA = makeTwoProviderLayer({
          name: "adv-6a-started-cancelled-kept",
          cwd: cwdA,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns: turnsA,
            capturedInjections: injA,
            cancelledRunOrdinals: new Set([2]),
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns: turnsA,
            capturedInjections: injA,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv6a:create"),
            threadId: threadA,
            projectId: ProjectId.make("project:adv-6a"),
            title: "Started-then-cancelled kept",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwdA,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6a:m1"),
            threadId: threadA,
            messageId: MessageId.make("adv6a:msg1"),
            text: "ADV6A_R1_DONE",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadA);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6a:m2"),
            threadId: threadA,
            messageId: MessageId.make("adv6a:msg2"),
            text: "ADV6A_R2_STARTED_THEN_CANCELLED",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const afterR2 = yield* waitForIdle(orchestrator, worker, threadA);
          const r2 = afterR2.runs.find((r) => r.ordinal === 2)!;
          assert.equal(r2.status, "cancelled");
          assert.isNotNull(r2.startedAt);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6a:m3"),
            threadId: threadA,
            messageId: MessageId.make("adv6a:msg3"),
            text: "ADV6A_R3_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadA);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6a:m4"),
            threadId: threadA,
            messageId: MessageId.make("adv6a:msg4"),
            text: "ADV6A_R4_BACK_TO_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadA);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(turnsA),
            yield* Ref.get(injA),
            CLAUDE_DRIVER,
          );
          assert.equal(countOccurrences(claudePayload, "ADV6A_R1_DONE"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV6A_R2_STARTED_THEN_CANCELLED"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV6A_R3_CLAUDE"), 1);

          const codexPayload = yield* serializeDriverInputs(
            yield* Ref.get(turnsA),
            yield* Ref.get(injA),
            CODEX_DRIVER,
          );
          assert.equal(countOccurrences(codexPayload, "ADV6A_R1_DONE"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV6A_R2_STARTED_THEN_CANCELLED"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV6A_R3_CLAUDE"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV6A_R4_BACK_TO_CODEX"), 1);
        }).pipe(Effect.provide(layerA));

        // Part B: prompt-dropped started-then-cancelled -> retry on Codex -> switch to Claude
        const cwdB = yield* checkpointWorkspace("adv-6b-started-cancelled-dropped");
        const threadB = ThreadId.make("thread:adv-6b");
        const turnsB = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const injB = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const layerB = makeTwoProviderLayer({
          name: "adv-6b-started-cancelled-dropped",
          cwd: cwdB,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns: turnsB,
            capturedInjections: injB,
            cancelledRunOrdinals: new Set([2]),
            promptDroppedRunOrdinals: new Set([2]),
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns: turnsB,
            capturedInjections: injB,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv6b:create"),
            threadId: threadB,
            projectId: ProjectId.make("project:adv-6b"),
            title: "Started-then-cancelled dropped",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwdB,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6b:m1"),
            threadId: threadB,
            messageId: MessageId.make("adv6b:msg1"),
            text: "ADV6B_R1_DONE",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadB);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6b:m2"),
            threadId: threadB,
            messageId: MessageId.make("adv6b:msg2"),
            text: "ADV6B_R2_DROPPED_CANCELLED",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadB);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6b:m3"),
            threadId: threadB,
            messageId: MessageId.make("adv6b:msg3"),
            text: "ADV6B_R3_CODEX_RETRY",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadB);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv6b:m4"),
            threadId: threadB,
            messageId: MessageId.make("adv6b:msg4"),
            text: "ADV6B_R4_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadB);

          const codexInjJson = yield* encodeJson(
            (yield* Ref.get(injB)).filter((i) => i.driver === CODEX_DRIVER).map((i) => i.items),
          );
          assert.equal(countOccurrences(codexInjJson, "ADV6B_R2_DROPPED_CANCELLED"), 1);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(turnsB),
            yield* Ref.get(injB),
            CLAUDE_DRIVER,
          );
          assert.equal(countOccurrences(claudePayload, "ADV6B_R1_DONE"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV6B_R2_DROPPED_CANCELLED"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV6B_R3_CODEX_RETRY"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV6B_R4_CLAUDE"), 1);
        }).pipe(Effect.provide(layerB));
      }),
  );

  it.live(
    "7. failed turn-start on A -> switch to B -> switch BACK to A -> next turn on A delivers failed ask exactly once without retryHandoff/providerSwitchHandoff duplication",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-7-failed-roundtrip");
        const threadId = ThreadId.make("thread:adv-7");
        const projectId = ProjectId.make("project:adv-7");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const failNextCodexStart = yield* Ref.make(false);

        const layer = makeTwoProviderLayer({
          name: "adv-7-failed-roundtrip",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            failStartOnce: failNextCodexStart,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv7:create"),
            threadId,
            projectId,
            title: "Failed turn-start roundtrip",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          // Run 1 succeeds on Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv7:m1"),
            threadId,
            messageId: MessageId.make("adv7:msg1"),
            text: "ADV7_R1_CODEX_OK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 2 fails at turn-start on Codex (Codex never received it!)
          yield* Ref.set(failNextCodexStart, true);
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv7:m2"),
            threadId,
            messageId: MessageId.make("adv7:msg2"),
            text: "ADV7_R2_TURN_START_FAILED",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const afterR2 = yield* waitForIdle(orchestrator, worker, threadId);
          assert.equal(afterR2.runs.find((r) => r.ordinal === 2)?.status, "failed");

          // Run 3 switches to Claude
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv7:m3"),
            threadId,
            messageId: MessageId.make("adv7:msg3"),
            text: "ADV7_R3_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 4 switches BACK to Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv7:m4"),
            threadId,
            messageId: MessageId.make("adv7:msg4"),
            text: "ADV7_R4_BACK_TO_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 5 continues on Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv7:m5"),
            threadId,
            messageId: MessageId.make("adv7:msg5"),
            text: "ADV7_R5_CODEX_FOLLOWUP",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
          );
          assert.equal(countOccurrences(claudePayload, "ADV7_R1_CODEX_OK"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV7_R2_TURN_START_FAILED"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV7_R3_CLAUDE"), 1);

          const codexPayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CODEX_DRIVER,
          );
          assert.equal(countOccurrences(codexPayload, "ADV7_R1_CODEX_OK"), 1);
          assert.equal(
            countOccurrences(codexPayload, "ADV7_R2_TURN_START_FAILED"),
            1,
            "Failed Run 2 should appear once across Codex turns+injections (not duplicated by retry+switch or Run 5)",
          );
          assert.equal(countOccurrences(codexPayload, "ADV7_R3_CLAUDE"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV7_R4_BACK_TO_CODEX"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV7_R5_CODEX_FOLLOWUP"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "8. retry after turn-start failure on same provider -> switch to B -> /clear -> switch to B respects both retry and /clear boundary",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-8-retry-then-clear");
        const threadId = ThreadId.make("thread:adv-8");
        const projectId = ProjectId.make("project:adv-8");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const refuseCount = yield* Ref.make(0);

        const layer = makeTwoProviderLayer({
          name: "adv-8-retry-then-clear",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            refuseStarts: refuseCount,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv8:create"),
            threadId,
            projectId,
            title: "Retry then /clear",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m1"),
            threadId,
            messageId: MessageId.make("adv8:msg1"),
            text: "ADV8_R1_CODEX_OK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 2 refused at turn start
          yield* Ref.set(refuseCount, 1);
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m2"),
            threadId,
            messageId: MessageId.make("adv8:msg2"),
            text: "ADV8_R2_REFUSED_START",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const afterR2 = yield* waitForIdle(orchestrator, worker, threadId);
          assert.equal(afterR2.runs.find((r) => r.ordinal === 2)?.status, "failed");

          // Run 3 retries on Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m3"),
            threadId,
            messageId: MessageId.make("adv8:msg3"),
            text: "ADV8_R3_CODEX_RETRY",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 4 switches to Claude
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m4"),
            threadId,
            messageId: MessageId.make("adv8:msg4"),
            text: "ADV8_R4_CLAUDE_BEFORE_CLEAR",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudeTurn1 = (yield* Ref.get(capturedTurns)).find(
            (t) => t.driver === CLAUDE_DRIVER && t.runOrdinal === 4,
          )!;
          const claudeInj1 = (yield* Ref.get(capturedInjections)).filter(
            (i) => i.driver === CLAUDE_DRIVER && i.nativeThreadId === claudeTurn1.nativeThreadId,
          );
          const claudePayload1 = `${yield* encodeJson(claudeInj1.map((i) => i.items))}\n===\n${claudeTurn1.text}`;
          assert.equal(countOccurrences(claudePayload1, "ADV8_R1_CODEX_OK"), 1);
          assert.equal(countOccurrences(claudePayload1, "ADV8_R2_REFUSED_START"), 1);
          assert.equal(countOccurrences(claudePayload1, "ADV8_R3_CODEX_RETRY"), 1);
          assert.equal(countOccurrences(claudePayload1, "ADV8_R4_CLAUDE_BEFORE_CLEAR"), 1);

          // Run 5: /clear on Codex
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m5"),
            threadId,
            messageId: MessageId.make("adv8:msg5"),
            text: "ADV8_R5_CLEAR_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            freshContext: true,
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 6: switch to Claude after /clear
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv8:m6"),
            threadId,
            messageId: MessageId.make("adv8:msg6"),
            text: "ADV8_R6_CLAUDE_AFTER_CLEAR",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const claudeTurn2 = (yield* Ref.get(capturedTurns)).find(
            (t) => t.driver === CLAUDE_DRIVER && t.runOrdinal === 6,
          )!;
          const claudeInj2 = (yield* Ref.get(capturedInjections)).filter(
            (i) => i.driver === CLAUDE_DRIVER && i.nativeThreadId === claudeTurn2.nativeThreadId,
          );
          const claudePayload2 = `${yield* encodeJson(claudeInj2.map((i) => i.items))}\n===\n${claudeTurn2.text}`;
          assert.equal(countOccurrences(claudePayload2, "ADV8_R1_CODEX_OK"), 0);
          assert.equal(countOccurrences(claudePayload2, "ADV8_R2_REFUSED_START"), 0);
          assert.equal(countOccurrences(claudePayload2, "ADV8_R3_CODEX_RETRY"), 0);
          assert.equal(countOccurrences(claudePayload2, "ADV8_R4_CLAUDE_BEFORE_CLEAR"), 0);
          assert.equal(countOccurrences(claudePayload2, "ADV8_R5_CLEAR_CODEX"), 1);
          assert.equal(countOccurrences(claudePayload2, "ADV8_R6_CLAUDE_AFTER_CLEAR"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "9. queued runs reordered across /clear + edited-then-cancelled queued run + promoted model switch",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-9-queue-reorder-clear");
        const threadId = ThreadId.make("thread:adv-9");
        const projectId = ProjectId.make("project:adv-9");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const hold1: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-9-queue-reorder-clear",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[1, hold1]]),
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv9:create"),
            threadId,
            projectId,
            title: "Queued reorder across /clear",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv9:m1"),
            threadId,
            messageId: MessageId.make("adv9:msg1"),
            text: "ADV9_R1_ACTIVE_PRE_CLEAR",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Deferred.await(hold1.started);

          // Queue Run 2 (Codex — will be reordered AFTER /clear Run 3!)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv9:q2"),
            threadId,
            messageId: MessageId.make("adv9:msg2"),
            text: "ADV9_Q2_MOVED_AFTER_CLEAR",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          // Queue Run 3 (/clear on Claude — will be reordered FIRST!)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv9:q3"),
            threadId,
            messageId: MessageId.make("adv9:msg3"),
            text: "ADV9_Q3_CLEAR_FIRST_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "queue_after_active" },
            freshContext: true,
            createdBy: "user",
            creationSource: "web",
          });
          // Queue Run 4 (Claude — edited then cancelled!)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv9:q4"),
            threadId,
            messageId: MessageId.make("adv9:msg4"),
            text: "ADV9_Q4_ORIG_CANCELLED",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "web",
          });
          const projQueued = yield* orchestrator.getThreadProjection(threadId);
          const q2 = projQueued.runs.find((r) => r.ordinal === 2)!;
          const q3 = projQueued.runs.find((r) => r.ordinal === 3)!;
          const q4 = projQueued.runs.find((r) => r.ordinal === 4)!;

          // Edit Q4 then cancel Q4
          yield* orchestrator.dispatch({
            type: "queued-run.edit",
            commandId: CommandId.make("adv9:edit4"),
            threadId,
            runId: q4.id,
            text: "ADV9_Q4_EDITED_THEN_CANCELLED",
          });
          yield* orchestrator.dispatch({
            type: "queued-run.cancel",
            commandId: CommandId.make("adv9:cancel4"),
            threadId,
            runId: q4.id,
          });
          // Reorder Q3 (/clear) ahead of Q2
          yield* orchestrator.dispatch({
            type: "queued-run.reorder",
            commandId: CommandId.make("adv9:reorder"),
            threadId,
            runId: q3.id,
            beforeRunId: q2.id,
          });

          // Release Run 1 so Q3 runs first (/clear on Claude), then Q2 promotes (switching Claude -> Codex)
          yield* Deferred.succeed(hold1.release, undefined);
          yield* waitForIdle(orchestrator, worker, threadId);

          const turns = yield* Ref.get(capturedTurns);
          const injections = yield* Ref.get(capturedInjections);
          const claudeTurn = turns.find((t) => t.driver === CLAUDE_DRIVER)!;
          assert.equal(countOccurrences(claudeTurn.text, "ADV9_Q3_CLEAR_FIRST_CLAUDE"), 1);
          assert.equal(countOccurrences(claudeTurn.text, "ADV9_R1_ACTIVE_PRE_CLEAR"), 0);
          assert.equal(countOccurrences(claudeTurn.text, "ADV9_Q4_ORIG_CANCELLED"), 0);
          assert.equal(countOccurrences(claudeTurn.text, "ADV9_Q4_EDITED_THEN_CANCELLED"), 0);

          // Q2 promoted onto a fresh Codex native session after /clear, switching from Claude -> Codex!
          const codexTurns = turns.filter((t) => t.driver === CODEX_DRIVER);
          assert.equal(codexTurns.length, 2);
          const q2CodexTurn = codexTurns[1]!;
          const q2CodexInj = injections.filter(
            (i) => i.driver === CODEX_DRIVER && i.nativeThreadId === q2CodexTurn.nativeThreadId,
          );
          const q2Payload = `${yield* encodeJson(q2CodexInj.map((i) => i.items))}\n===\n${q2CodexTurn.text}`;
          assert.equal(countOccurrences(q2Payload, "ADV9_Q3_CLEAR_FIRST_CLAUDE"), 1);
          assert.equal(countOccurrences(q2Payload, "ADV9_Q2_MOVED_AFTER_CLEAR"), 1);
          assert.equal(
            countOccurrences(q2Payload, "ADV9_R1_ACTIVE_PRE_CLEAR"),
            0,
            "Pre-/clear Run 1 leaked into reordered queued Run 2 promoted after /clear",
          );
          assert.equal(countOccurrences(q2Payload, "ADV9_Q4_ORIG_CANCELLED"), 0);
          assert.equal(countOccurrences(q2Payload, "ADV9_Q4_EDITED_THEN_CANCELLED"), 0);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "10. rollback across model switch (Codex -> Claude -> rollback Claude -> switch to Claude again) drops rolled-back turn and preserves kept Codex turn",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-10-rollback-cross-provider");
        const threadId = ThreadId.make("thread:adv-10");
        const projectId = ProjectId.make("project:adv-10");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);

        const layer = makeTwoProviderLayer({
          name: "adv-10-rollback-cross-provider",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            rollback: "truncates",
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            rollback: "replaces_native_thread",
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv10:create"),
            threadId,
            projectId,
            title: "Rollback across model switch",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv10:m1"),
            threadId,
            messageId: MessageId.make("adv10:msg1"),
            text: "ADV10_R1_CODEX_KEPT",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 2 switches to Claude (kept), Run 3 on Claude gets rolled back to Run 2!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv10:m2"),
            threadId,
            messageId: MessageId.make("adv10:msg2"),
            text: "ADV10_R2_CLAUDE_KEPT",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv10:m3"),
            threadId,
            messageId: MessageId.make("adv10:msg3"),
            text: "ADV10_R3_CLAUDE_ROLLED_BACK",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          yield* rollbackToRunOrdinal(orchestrator, worker, threadId, 2, 3, "adv10");

          // Run 4 switches BACK to Codex -> must see R1 (native) + R2 (handoff), NOT rolled-back R3!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv10:m4"),
            threadId,
            messageId: MessageId.make("adv10:msg4"),
            text: "ADV10_R4_CODEX_AFTER_ROLLBACK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          // Run 5 switches BACK to Claude -> must see R4 (handoff), NOT rolled-back R3, and no duplicate R1/R2!
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv10:m5"),
            threadId,
            messageId: MessageId.make("adv10:msg5"),
            text: "ADV10_R5_CLAUDE_FINAL",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const codexPayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CODEX_DRIVER,
          );
          assert.equal(countOccurrences(codexPayload, "ADV10_R1_CODEX_KEPT"), 1);
          assert.equal(countOccurrences(codexPayload, "ADV10_R2_CLAUDE_KEPT"), 1);
          assert.equal(
            countOccurrences(codexPayload, "ADV10_R3_CLAUDE_ROLLED_BACK"),
            0,
            "Rolled-back Claude Run 3 must not appear when switching back to Codex",
          );
          assert.equal(countOccurrences(codexPayload, "ADV10_R4_CODEX_AFTER_ROLLBACK"), 1);

          const claudeRun5Turn = (yield* Ref.get(capturedTurns)).find(
            (t) => t.driver === CLAUDE_DRIVER && t.runOrdinal === 5,
          )!;
          const claudeRun5Inj = (yield* Ref.get(capturedInjections)).filter(
            (i) => i.driver === CLAUDE_DRIVER && i.nativeThreadId === claudeRun5Turn.nativeThreadId,
          );
          const claudeRun5Payload = `${yield* encodeJson(claudeRun5Inj.map((i) => i.items))}\n===\n${claudeRun5Turn.text}`;
          assert.equal(
            countOccurrences(claudeRun5Payload, "ADV10_R3_CLAUDE_ROLLED_BACK"),
            0,
            "Rolled-back Claude Run 3 must not reappear on subsequent Claude run",
          );
          assert.equal(countOccurrences(claudeRun5Payload, "ADV10_R4_CODEX_AFTER_ROLLBACK"), 1);
          assert.equal(countOccurrences(claudeRun5Payload, "ADV10_R5_CLAUDE_FINAL"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "11. multi-generation fork (Grandparent -> Parent -> Child) with GP /clear, GP post-fork rollback, unitemized steers, and Child 2nd-turn model switch",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-11-multigen-fork");
        const gpId = ThreadId.make("thread:adv-11-gp");
        const parentId = ThreadId.make("thread:adv-11-parent");
        const childId = ThreadId.make("thread:adv-11-child");
        const projectId = ProjectId.make("project:adv-11");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);

        const layer = makeTwoProviderLayer({
          name: "adv-11-multigen-fork",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            rollback: "truncates",
            supportNativeFork: true,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv11:create-gp"),
            threadId: gpId,
            projectId,
            title: "Grandparent",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          // GP Run 1 (before /clear)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:gp1"),
            threadId: gpId,
            messageId: MessageId.make("adv11:gpmsg1"),
            text: "ADV11_GP_R1_BEFORE_CLEAR",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, gpId);

          // GP Run 2 (/clear)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:gp2"),
            threadId: gpId,
            messageId: MessageId.make("adv11:gpmsg2"),
            text: "ADV11_GP_R2_AFTER_CLEAR",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            freshContext: true,
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, gpId);

          // GP Run 3 (fork point for Parent; will be rolled back on GP AFTER Parent forks!)
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:gp3"),
            threadId: gpId,
            messageId: MessageId.make("adv11:gpmsg3"),
            text: "ADV11_GP_R3_FORK_POINT",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const gpAfter3 = yield* waitForIdle(orchestrator, worker, gpId);
          const gpRun3 = gpAfter3.runs.find((r) => r.ordinal === 3)!;
          yield* appendUnitemizedMessage({
            threadId: gpId,
            runId: gpRun3.id,
            messageId: MessageId.make("adv11:gp3-steer"),
            text: "ADV11_GP_R3_UNITEMIZED_STEER",
          });

          // Parent forks from GP Run 3 BEFORE GP rolls back Run 3
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make("adv11:fork-parent"),
            sourceThreadId: gpId,
            targetThreadId: parentId,
            sourcePoint: { type: "run", runId: gpRun3.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();

          // GP rolls back Run 3 and continues with Run 4 (must NOT leak to Parent/Child!)
          yield* rollbackToRunOrdinal(orchestrator, worker, gpId, 2, 3, "adv11-gp");
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:gp4"),
            threadId: gpId,
            messageId: MessageId.make("adv11:gpmsg4"),
            text: "ADV11_GP_R4_POST_FORK",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, gpId);

          // Parent completes Run 1 on Codex + unitemized steer
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:p1"),
            threadId: parentId,
            messageId: MessageId.make("adv11:pmsg1"),
            text: "ADV11_PARENT_R1_KEEP",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          const parentAfter1 = yield* waitForIdle(orchestrator, worker, parentId);
          const parentRun1 = parentAfter1.runs.find((r) => r.ordinal === 1)!;
          yield* appendUnitemizedMessage({
            threadId: parentId,
            runId: parentRun1.id,
            messageId: MessageId.make("adv11:p1-steer"),
            text: "ADV11_PARENT_R1_UNITEMIZED_STEER",
          });

          // Child forks natively from Parent Run 1
          yield* orchestrator.dispatch({
            type: "thread.fork",
            commandId: CommandId.make("adv11:fork-child"),
            sourceThreadId: parentId,
            targetThreadId: childId,
            sourcePoint: { type: "run", runId: parentRun1.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();

          // Child completes Run 1 on Codex, then switches to Claude on Run 2
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:c1"),
            threadId: childId,
            messageId: MessageId.make("adv11:cmsg1"),
            text: "ADV11_CHILD_R1_CODEX",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv11:c2"),
            threadId: childId,
            messageId: MessageId.make("adv11:cmsg2"),
            text: "ADV11_CHILD_R2_CLAUDE",
            attachments: [],
            modelSelection: CLAUDE_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, childId);

          const claudePayload = yield* serializeDriverInputs(
            yield* Ref.get(capturedTurns),
            yield* Ref.get(capturedInjections),
            CLAUDE_DRIVER,
            childId,
          );
          assert.equal(countOccurrences(claudePayload, "ADV11_GP_R1_BEFORE_CLEAR"), 0);
          assert.equal(countOccurrences(claudePayload, "ADV11_GP_R2_AFTER_CLEAR"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_GP_R3_FORK_POINT"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_GP_R3_UNITEMIZED_STEER"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_GP_R4_POST_FORK"), 0);
          assert.equal(countOccurrences(claudePayload, "ADV11_PARENT_R1_KEEP"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_PARENT_R1_UNITEMIZED_STEER"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_CHILD_R1_CODEX"), 1);
          assert.equal(countOccurrences(claudePayload, "ADV11_CHILD_R2_CLAUDE"), 1);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.live(
    "12. recovery handoff (prepareRecoveryHandoff on resume failure) must not leak a cancelled queued run that retained a user_message turn item",
    () =>
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace("adv-12-recovery-cancelled-queue");
        const threadId = ThreadId.make("thread:adv-12");
        const projectId = ProjectId.make("project:adv-12");
        const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
        const failResumeOnce = yield* Ref.make(false);
        const hold1: HoldSpec = {
          started: yield* Deferred.make<void>(),
          release: yield* Deferred.make<void>(),
        };

        const layer = makeTwoProviderLayer({
          name: "adv-12-recovery-cancelled-queue",
          cwd,
          codexAdapter: makeAdversarialAdapter({
            instanceId: CODEX_MODEL_SELECTION.instanceId,
            driver: CODEX_DRIVER,
            capabilities: CodexProviderCapabilities,
            modelSelection: CODEX_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
            holdsByOrdinal: new Map([[1, hold1]]),
            declineSteers: true,
            failResumeOnce,
          }),
          claudeAdapter: makeAdversarialAdapter({
            instanceId: CLAUDE_MODEL_SELECTION.instanceId,
            driver: CLAUDE_DRIVER,
            capabilities: ClaudeProviderCapabilities,
            modelSelection: CLAUDE_MODEL_SELECTION,
            capturedTurns,
            capturedInjections,
          }),
        });

        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make("adv12:create"),
            threadId,
            projectId,
            title: "Recovery handoff cancelled queued turn item",
            modelSelection: CODEX_MODEL_SELECTION,
            runtimeMode: "full-access",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "web",
            branch: null,
            worktreePath: cwd,
          });
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv12:m1"),
            threadId,
            messageId: MessageId.make("adv12:msg1"),
            text: "ADV12_R1_KEPT",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* Deferred.await(hold1.started);
          // Wait until the provider_turn.updated event is ingested into the projection
          // so steer_active routes to the live providerTurn.steer path (and declines via ProviderAdapterSteerDeclinedError).
          let whileActive = yield* orchestrator.getThreadProjection(threadId);
          // oxlint-disable-next-line t3code/no-polling-loop-in-tests -- the projection exposes no signal for a running provider turn.
          for (
            let i = 0;
            i < 50 && !whileActive.providerTurns.some((pt) => pt.status === "running");
            i++
          ) {
            // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- paces the bounded wait above.
            yield* Effect.sleep("10 millis");
            whileActive = yield* orchestrator.getThreadProjection(threadId);
          }
          const run1 = whileActive.runs.find((r) => r.ordinal === 1)!;
          assert.isTrue(
            whileActive.providerTurns.some((pt) => pt.status === "running"),
            "Run 1 must have a running provider turn before steering",
          );

          // Real production flow: user steers active Run 1, provider declines steer with
          // ProviderAdapterSteerDeclinedError -> orchestrator falls back to queue_after_active
          // (steerFollowUpOfRunId: run1.id), creating queued Run 2 and reassigning the user_message
          // turn item onto Run 2 with inputIntent="queued_turn", status="pending".
          const declinedMsgId = MessageId.make("adv12:msg2-declined-steer");
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv12:m2-steer"),
            threadId,
            messageId: declinedMsgId,
            text: "ADV12_R2_CANCELLED_QUEUED_STEER",
            attachments: [],
            modelSelection: CODEX_MODEL_SELECTION,
            dispatchMode: { type: "steer_active", targetRunId: run1.id },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();

          const withQueued = yield* orchestrator.getThreadProjection(threadId);
          const run2 = withQueued.runs.find((r) => r.ordinal === 2)!;
          assert.isDefined(run2, "Declined steer must fall back to queued Run 2");
          assert.equal(run2.status, "queued");
          assert.isNull(run2.startedAt);
          assert.isTrue(
            withQueued.turnItems.some(
              (item) =>
                item.type === "user_message" &&
                item.runId === run2.id &&
                item.messageId === declinedMsgId,
            ),
            "Declined steer fallback retains a user_message turn item on queued Run 2",
          );

          // User cancels the queued run before it ever starts, then Run 1 finishes normally.
          yield* orchestrator.dispatch({
            type: "queued-run.cancel",
            commandId: CommandId.make("adv12:cancel2"),
            threadId,
            runId: run2.id,
          });
          yield* Deferred.succeed(hold1.release, undefined);
          const afterCancel = yield* waitForIdle(orchestrator, worker, threadId);
          const cancelledRun2 = afterCancel.runs.find((r) => r.ordinal === 2)!;
          assert.equal(cancelledRun2.status, "cancelled");
          assert.isNull(cancelledRun2.startedAt);

          // Now Run 3 switches model on the same Codex provider thread (forcing a fresh
          // providerThreadLoadKey -> adapter.resumeThread), which hits a native resume failure
          // and triggers prepareRecoveryHandoff!
          yield* Ref.set(failResumeOnce, true);
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make("adv12:m3"),
            threadId,
            messageId: MessageId.make("adv12:msg3"),
            text: "ADV12_R3_AFTER_RECOVERY",
            attachments: [],
            modelSelection: {
              ...CODEX_MODEL_SELECTION,
              model: `${CODEX_MODEL_SELECTION.model}-alt`,
            },
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });
          yield* waitForIdle(orchestrator, worker, threadId);

          const codexTurns = (yield* Ref.get(capturedTurns)).filter(
            (t) => t.driver === CODEX_DRIVER,
          );
          const run3Turn = codexTurns.find((t) => t.runOrdinal === 3)!;
          const run3Inj = (yield* Ref.get(capturedInjections)).filter(
            (i) => i.driver === CODEX_DRIVER && i.nativeThreadId === run3Turn.nativeThreadId,
          );
          const recoveryPayload = `${yield* encodeJson(run3Inj.map((i) => i.items))}\n===\n${run3Turn.text}`;
          assert.equal(countOccurrences(recoveryPayload, "ADV12_R1_KEPT"), 1);
          assert.equal(countOccurrences(recoveryPayload, "ADV12_R3_AFTER_RECOVERY"), 1);
          assert.equal(
            countOccurrences(recoveryPayload, "ADV12_R2_CANCELLED_QUEUED_STEER"),
            0,
            "Never-started cancelled queued run leaked into prepareRecoveryHandoff",
          );
        }).pipe(Effect.provide(layer));
      }),
  );
});
