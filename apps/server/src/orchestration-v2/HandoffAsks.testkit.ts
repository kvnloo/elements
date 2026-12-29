import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import { assert, it } from "@effect/vitest";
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
import * as Stream from "effect/Stream";

import {
  ClaudeBackgroundWorkBlocksQueryReplacementError,
  ClaudeProviderCapabilities,
} from "./Adapters/ClaudeAdapter.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { CLAUDE_MODEL_SELECTION, CODEX_MODEL_SELECTION } from "../../testkit/fixtures/shared.ts";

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

export const WIRE: Array<{ native: string; driver: string; text: string }> = [];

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
                  Effect.sync(() => {
                    for (const item of historyResponseItems(history.messages, history.context)) {
                      if (item.role !== "user") continue;
                      WIRE.push({
                        native: history.providerThread.nativeThreadRef?.nativeId ?? "none",
                        driver: input.driver,
                        text: item.content[0]!.text,
                      });
                    }
                  }).pipe(
                    Effect.andThen(
                      Ref.update(input.capturedInjections!, (prev) => [
                        ...prev,
                        {
                          driver: input.driver,
                          threadId: history.providerThread.appThreadId,
                          providerThreadId: history.providerThread.id,
                          nativeThreadId: history.providerThread.nativeThreadRef?.nativeId ?? null,
                          items: historyResponseItems(history.messages, history.context),
                        },
                      ]),
                    ),
                    Effect.as(true),
                  ),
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
              WIRE.push({
                native: turnInput.providerThread.nativeThreadRef?.nativeId ?? "none",
                driver: input.driver,
                text: turnInput.message.text,
              });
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
                  yield* Effect.yieldNow;
                  yield* emitTerminal(false);
                }),
              );
            }),
          steerTurn: (steerInput) =>
            !input.declineSteers
              ? Effect.sync(() => {
                  WIRE.push({
                    native: steerInput.providerThread.nativeThreadRef?.nativeId ?? "none",
                    driver: input.driver,
                    text: steerInput.message.text,
                  });
                })
              : input.declineSteers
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
    // EffectWorker settles the rollback outbox row after run.updated with no subsequent event.
    for (let attempt = 0; attempt < 200; attempt++) {
      const effects = yield* outbox.listByCommandId(commandId);
      if (effects.every((effect) => effect.status !== "pending" && effect.status !== "running")) {
        break;
      }
      yield* worker.drain();
      yield* Effect.sleep("5 millis");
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
  readonly createdAt?: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const now = input.createdAt ?? (yield* DateTime.now);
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

const makeTwoProviderLayer = (input: {
  readonly name: string;
  readonly cwd: string;
  readonly codexAdapter: ProviderAdapter.ProviderAdapter["Service"];
  readonly claudeAdapter: ProviderAdapter.ProviderAdapter["Service"];
}) => {
  const databaseLayer = SqlitePersistence.layerMemory.pipe(Layer.provide(NodeServices.layer));
  return ProviderReplayHarness.layerWithRegistry(
    {
      name: input.name,
      runtimePolicyOverride: {
        cwd: input.cwd,
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly" },
      },
    },
    ProviderAdapterRegistry.layerFromAdapters([input.codexAdapter, input.claudeAdapter]),
    { databaseLayer },
  ).pipe(Layer.provideMerge(databaseLayer));
};

export const CX = CODEX_MODEL_SELECTION;
export const CL = CLAUDE_MODEL_SELECTION;

function world(
  name: string,
  opts: {
    holdCodex?: ReadonlyArray<number>;
    holdClaude?: ReadonlyArray<number>;
    failStartClaude?: boolean;
    failCodex?: ReadonlyArray<number>;
    dropCodex?: ReadonlyArray<number>;
    failClaude?: ReadonlyArray<number>;
    dropClaude?: ReadonlyArray<number>;
    rollbackMode?: "truncates" | "replaces_native_thread";
  } = {},
) {
  return Effect.gen(function* () {
    WIRE.length = 0;
    const cwd = yield* checkpointWorkspace(`f228-${name}`);
    const threadId = ThreadId.make(`thread:${name}`);
    const capturedTurns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const capturedInjections = yield* Ref.make<ReadonlyArray<CapturedInjection>>([]);
    const holds = new Map<string, HoldSpec>();
    const mk = (ns: ReadonlyArray<number>, p: string) => {
      const m = new Map<number, HoldSpec>();
      for (const n of ns) {
        const h = { started: Deferred.makeUnsafe<void>(), release: Deferred.makeUnsafe<void>() };
        m.set(n, h);
        holds.set(`${p}${n}`, h);
      }
      return m;
    };
    const failStartOnce = yield* Ref.make(false);
    const failResumeOnce = yield* Ref.make(false);
    const layer = makeTwoProviderLayer({
      name: `f228-${name}`,
      cwd,
      codexAdapter: makeAdversarialAdapter({
        instanceId: CX.instanceId,
        driver: CODEX_DRIVER,
        capabilities: CodexProviderCapabilities,
        modelSelection: CX,
        capturedTurns,
        capturedInjections,
        holdsByOrdinal: mk(opts.holdCodex ?? [], "cx"),
        rollback: opts.rollbackMode ?? "truncates",
        failResumeOnce,
        failedRunOrdinals: new Set(opts.failCodex ?? []),
        promptDroppedRunOrdinals: new Set(opts.dropCodex ?? []),
      }),
      // Real Claude has no injectHistory: history is rendered inline into the prompt.
      claudeAdapter: makeAdversarialAdapter({
        instanceId: CL.instanceId,
        driver: CLAUDE_DRIVER,
        capabilities: ClaudeProviderCapabilities,
        modelSelection: CL,
        capturedTurns,
        holdsByOrdinal: mk(opts.holdClaude ?? [], "cl"),
        failStartOnce,
        rollback: "truncates",
        failedRunOrdinals: new Set(opts.failClaude ?? []),
        promptDroppedRunOrdinals: new Set(opts.dropClaude ?? []),
      }),
    });
    return { cwd, threadId, holds, layer, failStartOnce, failResumeOnce };
  });
}

type World = Effect.Success<ReturnType<typeof world>>;
let seq = 0;
export const nextSeq = () => ++seq;

const api = (w: World) =>
  Effect.gen(function* () {
    const o = yield* Orchestrator.OrchestratorV2;
    const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
    const t = w.threadId;
    const cmd = () => CommandId.make(`c:${++seq}`);
    const proj = (id: ThreadId = t) => o.getThreadProjection(id);
    const create = o.dispatch({
      type: "thread.create",
      commandId: cmd(),
      threadId: t,
      projectId: ProjectId.make(`p:${t}`),
      title: "t",
      modelSelection: CX,
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
      branch: null,
      worktreePath: w.cwd,
    });
    const send = (
      text: string,
      model: ModelSelection = CX,
      mode: any = { type: "start_immediately" },
      thread: ThreadId = t,
    ) =>
      o.dispatch({
        type: "message.dispatch",
        commandId: cmd(),
        threadId: thread,
        messageId: MessageId.make(`m:${++seq}`),
        text,
        attachments: [],
        modelSelection: model,
        dispatchMode: mode,
        createdBy: "user",
        creationSource: "web",
      });
    const idle = (id: ThreadId = t) => waitForIdle(o, worker, id);
    const turn = (text: string, model: ModelSelection = CX, thread: ThreadId = t) =>
      send(text, model, { type: "start_immediately" }, thread).pipe(Effect.andThen(idle(thread)));
    const held = (key: string) =>
      Effect.gen(function* () {
        yield* worker.drain();
        yield* Deferred.await(w.holds.get(key)!.started);
        const run = (yield* proj()).runs.findLast((r) => r.status === "running")!;
        yield* waitForRunningProviderTurn(o, t, run.id);
        return run;
      });
    const release = (key: string) => Deferred.succeed(w.holds.get(key)!.release, undefined);
    const steer = (text: string, runId: RunId, model: ModelSelection = CX) =>
      send(text, model, { type: "steer_active", targetRunId: runId }).pipe(
        Effect.andThen(worker.drain()),
      );
    const queue = (text: string, model: ModelSelection = CX) =>
      send(text, model, { type: "queue_after_active" }).pipe(
        Effect.andThen(worker.drain()),
        Effect.andThen(proj()),
        Effect.map(
          (p) =>
            p.runs
              .filter((r) => r.status === "queued")
              .toSorted((a, b) => b.ordinal - a.ordinal)[0]!,
        ),
      );
    const cancelQueued = (runId: RunId) =>
      o.dispatch({ type: "queued-run.cancel", commandId: cmd(), threadId: t, runId });
    const promote = (queuedRunId: RunId, targetRunId: RunId) =>
      o
        .dispatch({
          type: "queued-message.promote-to-steer",
          commandId: cmd(),
          threadId: t,
          queuedRunId,
          targetRunId,
        })
        .pipe(Effect.andThen(worker.drain()));
    const rollback = (keep: number, gone: number) =>
      rollbackToRunOrdinal(o, worker, t, keep, gone, `${++seq}`);
    const unitemized = (text: string, ordinal: number) =>
      proj().pipe(
        Effect.flatMap((p) =>
          appendUnitemizedMessage({
            threadId: t,
            runId: p.runs.find((r) => r.ordinal === ordinal)!.id,
            messageId: MessageId.make(`m:un:${++seq}`),
            text,
          }),
        ),
      );
    const runless = (text: string, createdAt?: DateTime.Utc) =>
      appendUnitemizedMessage({
        threadId: t,
        runId: null,
        messageId: MessageId.make(`m:rl:${++seq}`),
        text,
        ...(createdAt === undefined ? {} : { createdAt }),
      });
    return {
      o,
      worker,
      create,
      send,
      turn,
      idle,
      held,
      release,
      steer,
      queue,
      cancelQueued,
      promote,
      rollback,
      unitemized,
      runless,
      proj,
    };
  });

export const hits = (hay: string, x: string) =>
  [...hay.matchAll(new RegExp(`${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "g"))].map(
    (m) => m.index,
  );

/** What the native thread that received the last provider input has been told, in order. */
export function checkNative(
  expected: ReadonlyArray<string>,
  forbidden: ReadonlyArray<string> = [],
  counts: Record<string, number> = {},
) {
  const native = WIRE.at(-1)!.native;
  const driver = WIRE.at(-1)!.driver;
  const seen = WIRE.filter((e) => e.native === native)
    .map((e) => e.text)
    .join("\n\u0000\n");
  const problems: Array<string> = [];
  for (const x of expected) {
    const n = hits(seen, x).length;
    const want = counts[x] ?? 1;
    if (n !== want)
      problems.push(`${JSON.stringify(x.slice(0, 60))} delivered ${n}x (want ${want})`);
  }
  for (const x of forbidden) {
    const n = hits(seen, x).length;
    if (n !== 0) problems.push(`FORBIDDEN ${JSON.stringify(x.slice(0, 60))} delivered ${n}x`);
  }
  const positions = expected.map((x) => hits(seen, x)[0] ?? -1).filter((i) => i >= 0);
  if (positions.some((p, i) => i > 0 && p < positions[i - 1]!)) {
    problems.push(
      `OUT OF ORDER: ${expected.map((x) => `${x.slice(0, 20)}@${seen.indexOf(x)}`).join(", ")}`,
    );
  }
  assert.deepStrictEqual(problems, [], `native ${driver} thread`);
}

export const scenario = (
  name: string,
  opts: Parameters<typeof world>[1],
  body: (a: Effect.Success<ReturnType<typeof api>>, w: World) => Effect.Effect<void, any, any>,
  timeout = 40_000,
) =>
  it.live(
    name,
    () =>
      Effect.gen(function* () {
        const w = yield* world(name.split(" ")[0]!, opts);
        yield* Effect.gen(function* () {
          const a = yield* api(w);
          yield* a.create;
          // oxlint-disable-next-line effecttsgo/any-unknown-in-error-context -- scenario bodies use whatever the world provides.
          yield* body(a, w);
        }).pipe(Effect.provide(w.layer));
      }).pipe(Effect.scoped),
    timeout,
  );

export const toolCall = (threadId: ThreadId, run: any) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make(`evt:tool:${++seq}`),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`turn-item:tool:${seq}`),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: run.ordinal * 100 + 1,
            status: "running",
            title: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
            type: "command_execution",
            input: "sleep 100",
            output: "",
          } as any,
        },
      ],
    });
  });

/** `t3_thread_read` as the thread's own agent calls it, over the real projection store. */
export const threadReader = (callerThreadId: ThreadId) =>
  Effect.gen(function* () {
    const envId = EnvironmentId.make("environment:handoff-asks");
    const layerConfig = ServerConfig.layerTest(process.cwd(), {
      prefix: "t3-handoff-asks-",
    }).pipe(Layer.provide(NodeServices.layer));
    const layerPolicy = ManagedPolicy.layerTest();
    const layerSettings = ServerSettings.layerTest().pipe(Layer.provide(layerPolicy));
    const layerEnv = Layer.succeed(
      ServerEnvironment.ServerEnvironment,
      ServerEnvironment.ServerEnvironment.of({
        getEnvironmentId: Effect.succeed(envId),
        getDescriptor: Effect.succeed({
          environmentId: envId,
          label: "Handoff Asks Test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        }),
      }),
    );
    const layerPeerLinks = PeerMcpClient.layer.pipe(
      Layer.provideMerge(PeerLinks.layer),
      Layer.provide(FetchHttpClient.layer),
    );
    const layerSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
      Layer.provideMerge(layerPeerLinks),
      Layer.provideMerge(layerEnv),
      Layer.provideMerge(
        ThreadManagementService.layer.pipe(
          Layer.provideMerge(CommandReceiptStore.layer),
          Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provideMerge(layerConfig))),
          Layer.provideMerge(layerSettings),
          Layer.provideMerge(layerPolicy),
        ),
      ),
      Layer.provide(FetchHttpClient.layer),
      Layer.provideMerge(
        Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, SecureRandom.layerWebCrypto),
      ),
    );
    const context = yield* Layer.build(
      OrchestratorMcpService.layer.pipe(Layer.provide(layerSupport)),
    );
    const service = Context.get(context, OrchestratorMcpService.OrchestratorMcpService);
    return (input: Parameters<typeof service.readThread>[1]) =>
      service.readThread(
        {
          environmentId: EnvironmentId.make("environment:handoff-asks"),
          requestNamespace: "handoff-asks",
          thread: {
            threadId: callerThreadId,
            providerSessionId: "handoff-asks",
            providerInstanceId: CX.instanceId,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        },
        input,
      );
  });
