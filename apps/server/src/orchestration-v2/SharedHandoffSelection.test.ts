import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ContextHandoffService from "./ContextHandoffService.ts";

const NOW = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
const PROVIDER_A = ProviderInstanceId.make("codex");

const makeRun = (input: {
  readonly id: string;
  readonly threadId?: ThreadId;
  readonly ordinal: number;
  readonly status: OrchestrationV2Run["status"];
  readonly providerThreadId?: ProviderThreadId | null;
  readonly requestedAt?: DateTime.Utc;
  readonly startedAt?: DateTime.Utc | null;
  readonly completedAt?: DateTime.Utc | null;
}): OrchestrationV2Run => ({
  id: RunId.make(input.id),
  threadId: input.threadId ?? ThreadId.make("thread:child"),
  ordinal: input.ordinal,
  status: input.status,
  providerInstanceId: PROVIDER_A,
  providerThreadId: input.providerThreadId ?? null,
  modelSelection: { instanceId: PROVIDER_A, model: "gpt-5.4" },
  userMessageId: MessageId.make(`msg:${input.id}`),
  rootNodeId: `node:${input.id}` as OrchestrationV2Run["rootNodeId"],
  activeAttemptId: `attempt:${input.id}` as OrchestrationV2Run["activeAttemptId"],
  queuePosition: null,
  requestedAt: input.requestedAt ?? NOW,
  startedAt: input.startedAt === undefined ? (input.requestedAt ?? NOW) : input.startedAt,
  completedAt: input.completedAt ?? null,
  checkpointId: null,
  contextHandoffId: null,
});

const makeUserItem = (input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly ordinal: number;
  readonly text: string;
}): OrchestrationV2TurnItem => ({
  id: TurnItemId.make(`item:${input.id}`),
  threadId: input.threadId,
  runId: input.runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: input.ordinal,
  status: "completed",
  title: null,
  startedAt: NOW,
  completedAt: NOW,
  updatedAt: NOW,
  createdBy: "user",
  creationSource: "web",
  type: "user_message",
  inputIntent: "turn_start",
  messageId: MessageId.make(`msg:${input.id}`),
  text: input.text,
  attachments: [],
});

const makeAsk = (input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly text: string;
  readonly createdAt?: DateTime.Utc;
}): OrchestrationV2ConversationMessage => ({
  id: MessageId.make(`ask:${input.id}`),
  threadId: input.threadId,
  runId: input.runId,
  nodeId: null,
  role: "user",
  createdBy: "user",
  creationSource: "web",
  text: input.text,
  attachments: [],
  streaming: false,
  createdAt: input.createdAt ?? NOW,
  updatedAt: input.createdAt ?? NOW,
});

const makeThread = (input: {
  readonly id: ThreadId;
  readonly forkedFrom?: OrchestrationV2AppThread["forkedFrom"];
  readonly createdAt?: DateTime.Utc;
}): OrchestrationV2AppThread => ({
  id: input.id,
  projectId: ProjectId.make("project:test"),
  title: "Test thread",
  modelSelection: { instanceId: PROVIDER_A, model: "gpt-5.4" },
  providerInstanceId: PROVIDER_A,
  activeProviderThreadId: null,
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  createdBy: "user",
  creationSource: "web",
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: input.id },
  forkedFrom: input.forkedFrom ?? null,
  createdAt: input.createdAt ?? NOW,
  updatedAt: input.createdAt ?? NOW,
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  snoozedUntil: null,
  snoozedAt: null,
  deletedAt: null,
});

describe("Shared handoff selection rule", () => {
  it("classifies handoff source runs consistently across all run statuses", () => {
    assert.isTrue(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r1", ordinal: 1, status: "completed" }),
      ),
    );
    assert.isTrue(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r2", ordinal: 2, status: "waiting" }),
      ),
    );
    assert.isTrue(
      ContextHandoffService.isHandoffSourceRun(makeRun({ id: "r3", ordinal: 3, status: "failed" })),
    );
    assert.isTrue(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r4", ordinal: 4, status: "interrupted" }),
      ),
    );
    assert.isTrue(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r5", ordinal: 5, status: "cancelled", startedAt: NOW }),
      ),
    );
    assert.isFalse(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r6", ordinal: 6, status: "cancelled", startedAt: null }),
      ),
    );
    assert.isFalse(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r7", ordinal: 7, status: "queued", startedAt: null }),
      ),
    );
    assert.isFalse(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r8", ordinal: 8, status: "rolled_back" }),
      ),
    );
    assert.isFalse(
      ContextHandoffService.isHandoffSourceRun(
        makeRun({ id: "r9", ordinal: 9, status: "running" }),
      ),
    );
  });

  it("selectHandoffRuns enforces boundary, delta cutoff, and explicit active-run opt-in", () => {
    const r1 = makeRun({ id: "r1", ordinal: 1, status: "completed" });
    const r2 = makeRun({ id: "r2", ordinal: 2, status: "rolled_back" });
    const r3 = makeRun({ id: "r3", ordinal: 3, status: "cancelled", startedAt: null });
    const r4 = makeRun({ id: "r4", ordinal: 4, status: "queued", startedAt: null });
    const r5 = makeRun({ id: "r5", ordinal: 5, status: "running" });

    const full = ContextHandoffService.selectHandoffRuns([r1, r2, r3, r4, r5], {
      contextBoundary: 0,
      throughOrdinal: 5,
      includeRunIds: new Set([r5.id]),
    });
    assert.deepEqual(
      full.map((r) => r.id),
      [r1.id, r5.id],
    );

    const delta = ContextHandoffService.selectHandoffRuns([r1, r2, r3, r4, r5], {
      contextBoundary: 0,
      afterOrdinal: 1,
      throughOrdinal: 5,
      includeRunIds: new Set([r5.id]),
    });
    assert.deepEqual(
      delta.map((r) => r.id),
      [r5.id],
    );

    const postClear = ContextHandoffService.selectHandoffRuns([r1, r2, r3, r4, r5], {
      contextBoundary: 3,
      throughOrdinal: 5,
      includeRunIds: new Set([r5.id]),
    });
    assert.deepEqual(
      postClear.map((r) => r.id),
      [r5.id],
    );
  });

  it.effect(
    "selectThreadHandoffHistory loads fork ancestors only on full context and excludes never-started cancelled items on preloaded recovery",
    () =>
      Effect.gen(function* () {
        const parentId = ThreadId.make("thread:parent");
        const childId = ThreadId.make("thread:child");
        const p1 = makeRun({ id: "p1", threadId: parentId, ordinal: 1, status: "completed" });
        const c1 = makeRun({ id: "c1", threadId: childId, ordinal: 1, status: "completed" });
        const c2 = makeRun({
          id: "c2",
          threadId: childId,
          ordinal: 2,
          status: "cancelled",
          startedAt: null,
        });
        const c3 = makeRun({ id: "c3", threadId: childId, ordinal: 3, status: "running" });

        const parentItem = makeUserItem({
          id: "p1",
          threadId: parentId,
          runId: p1.id,
          ordinal: 1,
          text: "PARENT_ASK",
        });
        const c1Item = makeUserItem({
          id: "c1",
          threadId: childId,
          runId: c1.id,
          ordinal: 1,
          text: "CHILD_R1",
        });
        const c2Item = makeUserItem({
          id: "c2",
          threadId: childId,
          runId: c2.id,
          ordinal: 2,
          text: "CANCELLED_QUEUED_ITEM",
        });
        const c3Item = makeUserItem({
          id: "c3",
          threadId: childId,
          runId: c3.id,
          ordinal: 3,
          text: "CHILD_R3_ACTIVE",
        });

        const parentThread = makeThread({ id: parentId });
        const childThread = makeThread({
          id: childId,
          forkedFrom: { type: "run", threadId: parentId, runId: p1.id },
        });

        const store = {
          getForkSourceRunIds: () => Effect.succeed([p1.id]),
          getThreadRecords: (
            threadId: ThreadId,
            _fields: ReadonlyArray<string>,
            options?: { readonly turnItemRunIds?: ReadonlyArray<RunId | null> },
          ) => {
            if (threadId === parentId) {
              return Effect.succeed({
                thread: parentThread,
                runs: [p1],
                attempts: [],
                turnItems: [parentItem],
              }) as never;
            }
            const allowed = new Set(options?.turnItemRunIds ?? []);
            const childItems = [c1Item, c2Item, c3Item].filter((item) =>
              options?.turnItemRunIds === undefined ? true : allowed.has(item.runId),
            );
            return Effect.succeed({
              thread: childThread,
              runs: [c1, c2, c3],
              attempts: [],
              turnItems: childItems,
            }) as never;
          },
          getThreadUserAsks: (threadId: ThreadId) =>
            Effect.succeed(
              threadId === parentId
                ? [
                    makeAsk({
                      id: "p1",
                      threadId: parentId,
                      runId: p1.id,
                      text: "PARENT_UNITEMIZED",
                    }),
                  ]
                : [
                    makeAsk({ id: "c1", threadId: childId, runId: c1.id, text: "CHILD_R1_ASK" }),
                    makeAsk({
                      id: "c2",
                      threadId: childId,
                      runId: c2.id,
                      text: "CANCELLED_QUEUED_ASK",
                    }),
                    makeAsk({ id: "c3", threadId: childId, runId: c3.id, text: "CHILD_R3_ASK" }),
                  ],
            ),
        };

        const fullSteer = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread: childThread,
          runs: [c1, c2, c3],
          contextBoundary: 0,
          needsFullContext: true,
          throughOrdinal: 3,
          includeRunIds: new Set([c3.id]),
        });
        assert.equal(fullSteer.strategy, "full_thread_summary");
        assert.deepEqual(
          fullSteer.items.map((item) =>
            "type" in item && item.type === "user_message" ? item.text : "",
          ),
          ["PARENT_ASK", "CHILD_R1", "CHILD_R3_ACTIVE"],
        );
        assert.deepEqual(
          fullSteer.asks.map((ask) => ask.text),
          ["PARENT_UNITEMIZED", "CHILD_R1_ASK", "CHILD_R3_ASK"],
        );

        const deltaSteerBack = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread: childThread,
          runs: [c1, c2, c3],
          contextBoundary: 0,
          needsFullContext: false,
          targetLastDeliveredOrdinal: 1,
          throughOrdinal: 3,
          includeRunIds: new Set([c3.id]),
        });
        assert.equal(deltaSteerBack.strategy, "delta_since_target_last_seen");
        assert.deepEqual(
          deltaSteerBack.items.map((item) =>
            "type" in item && item.type === "user_message" ? item.text : "",
          ),
          ["CHILD_R3_ACTIVE"],
        );
        assert.deepEqual(
          deltaSteerBack.asks.map((ask) => ask.text),
          ["CHILD_R3_ASK"],
        );

        const preloadedRecovery = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread: childThread,
          runs: [c1, c2, c3],
          contextBoundary: 0,
          needsFullContext: true,
          throughOrdinal: 2,
          preloadedTurnItems: [c1Item, c2Item],
        });
        assert.deepEqual(
          preloadedRecovery.items.map((item) =>
            "type" in item && item.type === "user_message" ? item.text : "",
          ),
          ["PARENT_ASK", "CHILD_R1"],
        );
        assert.deepEqual(
          preloadedRecovery.asks.map((ask) => ask.text),
          ["PARENT_UNITEMIZED", "CHILD_R1_ASK"],
        );
      }),
  );

  it.effect(
    "preserves runless asks across delta handoffs using targetLastDeliveredAt while respecting contextBoundary and fork completion",
    () =>
      Effect.gen(function* () {
        const t = (sec: number) => DateTime.makeUnsafe(DateTime.toEpochMillis(NOW) + sec * 1000);
        const threadId = ThreadId.make("thread:delta-runless");
        const parentId = ThreadId.make("thread:parent-runless");
        const ptA = ProviderThreadId.make("pt:a");
        const ptB = ProviderThreadId.make("pt:b");

        const r1 = makeRun({
          id: "r1",
          threadId,
          ordinal: 1,
          status: "completed",
          providerThreadId: ptA,
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(20),
        });
        const r2 = makeRun({
          id: "r2",
          threadId,
          ordinal: 2,
          status: "completed",
          providerThreadId: ptB,
          requestedAt: t(40),
          startedAt: t(40),
          completedAt: t(50),
        });
        const r3 = makeRun({
          id: "r3",
          threadId,
          ordinal: 3,
          status: "running",
          providerThreadId: ptA,
          requestedAt: t(70),
          startedAt: t(70),
        });

        const history = ContextHandoffService.providerThreadHistory(
          {
            runs: [r1, r2, r3],
            attempts: [
              {
                id: RunAttemptId.make("attempt:r1"),
                threadId,
                runId: r1.id,
                attemptOrdinal: 1,
                rootNodeId: NodeId.make("node:r1"),
                providerInstanceId: PROVIDER_A,
                providerThreadId: ptA,
                status: "completed",
                startedAt: t(10),
                completedAt: t(20),
              } as never,
            ],
            providerTurns: [
              {
                id: ProviderTurnId.make("turn:r1"),
                threadId,
                providerThreadId: ptA,
                runAttemptId: RunAttemptId.make("attempt:r1"),
                status: "completed",
                startedAt: t(10),
                completedAt: t(25),
              } as never,
            ],
          },
          ptA,
          r1,
          true,
        );
        assert.equal(history?.targetLastDeliveredOrdinal, 1);
        assert.equal(
          history?.targetLastDeliveredAt
            ? DateTime.toEpochMillis(history.targetLastDeliveredAt)
            : null,
          DateTime.toEpochMillis(t(25)),
        );

        const thread = makeThread({ id: threadId });
        const asks = [
          makeAsk({
            id: "old-fb",
            threadId,
            runId: null,
            text: "BEFORE_DELIVERY",
            createdAt: t(15),
          }),
          makeAsk({ id: "at-deliv", threadId, runId: null, text: "AT_DELIVERY", createdAt: t(25) }),
          makeAsk({
            id: "mid-fb",
            threadId,
            runId: null,
            text: "AFTER_DELIVERY_BEFORE_CLEAR",
            createdAt: t(35),
          }),
          makeAsk({ id: "r2-ask", threadId, runId: r2.id, text: "R2_ASK", createdAt: t(40) }),
          makeAsk({
            id: "new-fb",
            threadId,
            runId: null,
            text: "AFTER_CLEAR_FEEDBACK",
            createdAt: t(60),
          }),
        ];
        const store = {
          getForkSourceRunIds: () => Effect.succeed([]),
          getThreadRecords: () =>
            Effect.succeed({ thread, runs: [r1, r2, r3], attempts: [], turnItems: [] }) as never,
          getThreadUserAsks: () => Effect.succeed(asks),
        };

        const deltaNoClear = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1, r2, r3],
          contextBoundary: 0,
          needsFullContext: false,
          targetLastDeliveredOrdinal: 1,
          targetLastDeliveredAt: history?.targetLastDeliveredAt ?? null,
          throughOrdinal: 2,
        });
        assert.deepEqual(
          deltaNoClear.asks.map((ask) => ask.text),
          ["AFTER_DELIVERY_BEFORE_CLEAR", "R2_ASK", "AFTER_CLEAR_FEEDBACK"],
        );

        const deltaAfterClear = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1, r2, r3],
          contextBoundary: 2,
          needsFullContext: false,
          targetLastDeliveredOrdinal: 1,
          targetLastDeliveredAt: history?.targetLastDeliveredAt ?? null,
          throughOrdinal: 2,
        });
        assert.deepEqual(
          deltaAfterClear.asks.map((ask) => ask.text),
          ["R2_ASK", "AFTER_CLEAR_FEEDBACK"],
        );

        const p1 = makeRun({
          id: "p1",
          threadId: parentId,
          ordinal: 1,
          status: "completed",
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(20),
        });
        const parentThread = makeThread({ id: parentId });
        const childThread = makeThread({
          id: threadId,
          forkedFrom: { type: "run", threadId: parentId, runId: p1.id },
          createdAt: t(30),
        });
        const forkStore = {
          getForkSourceRunIds: () => Effect.succeed([p1.id]),
          getThreadRecords: (tid: ThreadId) =>
            Effect.succeed(
              tid === parentId
                ? { thread: parentThread, runs: [p1], attempts: [], turnItems: [] }
                : { thread: childThread, runs: [r3], attempts: [], turnItems: [] },
            ) as never,
          getThreadUserAsks: (tid: ThreadId) =>
            Effect.succeed(
              tid === parentId
                ? [
                    makeAsk({
                      id: "pf-1",
                      threadId: parentId,
                      runId: null,
                      text: "PARENT_BEFORE_FORK",
                      createdAt: t(15),
                    }),
                    makeAsk({
                      id: "pf-2",
                      threadId: parentId,
                      runId: null,
                      text: "PARENT_AFTER_FORK",
                      createdAt: t(90),
                    }),
                  ]
                : [],
            ),
        };
        const inheritedOnly = yield* ContextHandoffService.readInheritedHandoffHistory(
          forkStore,
          childThread,
        );
        assert.deepEqual(
          inheritedOnly.asks.map((ask) => ask.text),
          ["PARENT_BEFORE_FORK"],
        );

        const forked = yield* ContextHandoffService.selectThreadHandoffHistory(forkStore, {
          thread: childThread,
          runs: [r3],
          contextBoundary: 0,
          needsFullContext: true,
          throughOrdinal: 3,
          includeRunIds: new Set([r3.id]),
        });
        assert.deepEqual(
          forked.asks.map((ask) => ask.text),
          ["PARENT_BEFORE_FORK"],
        );
      }),
  );

  it.effect(
    "bounds fork runless asks by immutable cutoffAt and fork.createdAt even after parent rollback rewrites completedAt",
    () =>
      Effect.gen(function* () {
        const parentId = ThreadId.make("thread:parent-rb-fork");
        const childId = ThreadId.make("thread:child-rb-fork");
        const t = (sec: number) =>
          DateTime.makeUnsafe(`2026-01-01T00:00:${String(sec).padStart(2, "0")}.000Z`);
        // Parent run 1 originally finished at t(20), forked at t(30), then parent rolled back at t(59).
        const rolledBackParentRun = makeRun({
          id: "p1-rb",
          threadId: parentId,
          ordinal: 1,
          status: "rolled_back",
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(59),
        });
        const parentThread = makeThread({ id: parentId, createdAt: t(5) });
        const childWithCutoff = makeThread({
          id: childId,
          forkedFrom: {
            type: "run",
            threadId: parentId,
            runId: rolledBackParentRun.id,
            cutoffAt: t(20),
          },
          createdAt: t(30),
        });
        const legacyChildWithoutCutoff = makeThread({
          id: childId,
          forkedFrom: {
            type: "run",
            threadId: parentId,
            runId: rolledBackParentRun.id,
          },
          createdAt: t(30),
        });
        const store = {
          getForkSourceRunIds: () => Effect.succeed([rolledBackParentRun.id]),
          getThreadRecords: (tid: ThreadId) =>
            Effect.succeed(
              tid === parentId
                ? {
                    thread: parentThread,
                    runs: [rolledBackParentRun],
                    attempts: [],
                    turnItems: [],
                  }
                : { thread: childWithCutoff, runs: [], attempts: [], turnItems: [] },
            ) as never,
          getThreadUserAsks: (tid: ThreadId) =>
            Effect.succeed(
              tid === parentId
                ? [
                    makeAsk({
                      id: "rb-before-run-end",
                      threadId: parentId,
                      runId: null,
                      text: "BEFORE_RUN_END",
                      createdAt: t(15),
                    }),
                    makeAsk({
                      id: "rb-between-run-and-fork",
                      threadId: parentId,
                      runId: null,
                      text: "BETWEEN_RUN_AND_FORK",
                      createdAt: t(25),
                    }),
                    makeAsk({
                      id: "rb-after-fork-before-rollback",
                      threadId: parentId,
                      runId: null,
                      text: "AFTER_FORK_BEFORE_ROLLBACK",
                      createdAt: t(45),
                    }),
                  ]
                : [],
            ),
        };

        const withCutoff = yield* ContextHandoffService.readInheritedHandoffHistory(
          store,
          childWithCutoff,
        );
        assert.deepEqual(
          withCutoff.asks.map((ask) => ask.text),
          ["BEFORE_RUN_END"],
        );

        const legacyWithoutCutoff = yield* ContextHandoffService.readInheritedHandoffHistory(
          store,
          legacyChildWithoutCutoff,
        );
        assert.deepEqual(
          legacyWithoutCutoff.asks.map((ask) => ask.text),
          ["BEFORE_RUN_END", "BETWEEN_RUN_AND_FORK"],
        );
      }),
  );

  it.effect(
    "applies cut-attempt delivery timestamp when switching back during run 1 (ordinal 0)",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make("thread:run1-cut");
        const ptA = ProviderThreadId.make("pt:a-run1");
        const ptB = ProviderThreadId.make("pt:b-run1");
        const t = (sec: number) =>
          DateTime.makeUnsafe(`2026-01-01T00:00:${String(sec).padStart(2, "0")}.000Z`);
        const r1 = makeRun({
          id: "r1-cut",
          threadId,
          ordinal: 1,
          status: "completed",
          providerThreadId: ptB,
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(22),
        });
        const turnAId = ProviderTurnId.make("turn:a1");
        const attemptA = {
          id: RunAttemptId.make("att:a1"),
          runId: r1.id,
          attemptOrdinal: 1,
          providerInstanceId: PROVIDER_A,
          providerThreadId: ptA,
          providerTurnId: turnAId,
          reason: "initial" as const,
          rootNodeId: NodeId.make("node:a1"),
          status: "superseded" as const,
          startedAt: t(10),
          completedAt: t(15),
        };
        const attemptB = {
          id: RunAttemptId.make("att:b1"),
          runId: r1.id,
          attemptOrdinal: 2,
          providerInstanceId: PROVIDER_A,
          providerThreadId: ptB,
          providerTurnId: null,
          reason: "steering_restart" as const,
          rootNodeId: NodeId.make("node:b1"),
          status: "completed" as const,
          startedAt: t(16),
          completedAt: t(22),
        };
        const turnA = {
          id: turnAId,
          providerThreadId: ptA,
          nodeId: NodeId.make("node:a1"),
          runAttemptId: attemptA.id,
          nativeTurnRef: null,
          ordinal: 1,
          status: "interrupted" as const,
          startedAt: t(10),
          completedAt: t(15),
        };
        const history = ContextHandoffService.providerThreadHistory(
          { runs: [r1], attempts: [attemptA, attemptB], providerTurns: [turnA] },
          ptA,
          undefined,
          true,
        );
        assert.equal(history?.targetLastDeliveredOrdinal, 0);
        assert.isDefined(history?.cutRun);
        assert.equal(
          history?.targetLastDeliveredAt
            ? DateTime.toEpochMillis(history.targetLastDeliveredAt)
            : 0,
          DateTime.toEpochMillis(t(10)),
        );

        const thread = makeThread({ id: threadId });
        const store = {
          getForkSourceRunIds: () => Effect.succeed([]),
          getThreadRecords: () =>
            Effect.succeed({
              thread,
              runs: [r1],
              attempts: [attemptA, attemptB],
              turnItems: [],
            }) as never,
          getProviderSwitchHistory: () => Effect.succeed([]),
          getThreadUserAsks: () =>
            Effect.succeed([
              makeAsk({
                id: "pre-cut",
                threadId,
                runId: null,
                text: "ALREADY_DELIVERED_BEFORE_CUT",
                createdAt: t(5),
              }),
              makeAsk({
                id: "post-cut",
                threadId,
                runId: null,
                text: "NEW_AFTER_CUT",
                createdAt: t(25),
              }),
            ]),
        };

        const delta = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1],
          contextBoundary: 0,
          needsFullContext: false,
          ...history,
          throughOrdinal: 1,
        });
        assert.deepEqual(
          delta.asks.map((ask) => ask.text),
          ["NEW_AFTER_CUT"],
        );
      }),
  );

  it.effect(
    "providerThreadHistory does not advance targetLastDeliveredAt past a contextDeferred slash-command turn",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make("thread:deferred-turn");
        const ptA = ProviderThreadId.make("pt:a-deferred");
        const t = (sec: number) => DateTime.makeUnsafe(DateTime.toEpochMillis(NOW) + sec * 1000);

        const r1 = makeRun({
          id: "r1-delivered",
          threadId,
          ordinal: 1,
          status: "completed",
          providerThreadId: ptA,
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(20),
        });
        const r2Deferred = makeRun({
          id: "r2-deferred-slash",
          threadId,
          ordinal: 2,
          status: "completed",
          providerThreadId: ptA,
          requestedAt: t(40),
          startedAt: t(40),
          completedAt: t(50),
        });
        const attempt1 = {
          id: RunAttemptId.make("attempt:r1-delivered"),
          runId: r1.id,
          threadId,
          attemptOrdinal: 1,
          providerInstanceId: PROVIDER_A,
          providerThreadId: ptA,
          providerTurnId: ProviderTurnId.make("pturn:1"),
          reason: "initial" as const,
          rootNodeId: NodeId.make("node:r1"),
          status: "completed" as const,
          startedAt: t(10),
          completedAt: t(20),
        };
        const attempt2 = {
          id: RunAttemptId.make("attempt:r2-deferred-slash"),
          runId: r2Deferred.id,
          threadId,
          attemptOrdinal: 1,
          providerInstanceId: PROVIDER_A,
          providerThreadId: ptA,
          providerTurnId: ProviderTurnId.make("pturn:2"),
          reason: "initial" as const,
          rootNodeId: NodeId.make("node:r2"),
          status: "completed" as const,
          startedAt: t(40),
          completedAt: t(50),
        };
        const turn1 = {
          id: ProviderTurnId.make("pturn:1"),
          providerThreadId: ptA,
          nodeId: NodeId.make("node:r1"),
          runAttemptId: attempt1.id,
          nativeTurnRef: null,
          ordinal: 1,
          status: "completed" as const,
          startedAt: t(10),
          completedAt: t(20),
        };
        const turn2Deferred = {
          id: ProviderTurnId.make("pturn:2"),
          providerThreadId: ptA,
          nodeId: NodeId.make("node:r2"),
          runAttemptId: attempt2.id,
          nativeTurnRef: null,
          ordinal: 2,
          status: "completed" as const,
          contextDeferred: true,
          startedAt: t(40),
          completedAt: t(50),
        };

        const history = ContextHandoffService.providerThreadHistory(
          {
            runs: [r1, r2Deferred],
            attempts: [attempt1, attempt2],
            providerTurns: [turn1, turn2Deferred],
          },
          ptA,
          r2Deferred,
          true,
        );
        assert.equal(history?.targetLastDeliveredOrdinal, 2);
        assert.equal(
          history?.targetLastDeliveredAt
            ? DateTime.toEpochMillis(history.targetLastDeliveredAt)
            : 0,
          DateTime.toEpochMillis(t(20)),
        );

        const r3Other = makeRun({
          id: "r3-other-provider",
          threadId,
          ordinal: 3,
          status: "completed",
          providerThreadId: ProviderThreadId.make("pt:b-other"),
          requestedAt: t(55),
          startedAt: t(55),
          completedAt: t(60),
        });
        const thread = makeThread({ id: threadId });
        const store = {
          getForkSourceRunIds: () => Effect.succeed([]),
          getThreadRecords: () =>
            Effect.succeed({
              thread,
              runs: [r1, r2Deferred, r3Other],
              attempts: [attempt1, attempt2],
              turnItems: [],
            }) as never,
          getProviderSwitchHistory: () => Effect.succeed([]),
          getThreadUserAsks: () =>
            Effect.succeed([
              makeAsk({
                id: "pre-r1",
                threadId,
                runId: null,
                text: "BEFORE_R1",
                createdAt: t(15),
              }),
              makeAsk({
                id: "between-r1-and-slash",
                threadId,
                runId: null,
                text: "PRESERVED_ACROSS_DEFERRED_SLASH",
                createdAt: t(30),
              }),
            ]),
        };

        const delta = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1, r2Deferred, r3Other],
          contextBoundary: 0,
          needsFullContext: false,
          ...history,
          throughOrdinal: 3,
        });
        assert.deepEqual(
          delta.asks.map((ask) => ask.text),
          ["PRESERVED_ACROSS_DEFERRED_SLASH"],
        );
      }),
  );

  it.effect(
    "preserves runless feedback when switching back to a provider whose only prior turn was deferred (and still respects contextBoundary)",
    () =>
      Effect.gen(function* () {
        const threadId = ThreadId.make("t-deferred-only-provider");
        const ptA = ProviderThreadId.make("pt:a-deferred-only");
        const ptB = ProviderThreadId.make("pt:b-active");
        const t = (sec: number) => DateTime.makeUnsafe(DateTime.toEpochMillis(NOW) + sec * 1000);
        const r1Deferred = makeRun({
          id: "r1-deferred-status",
          threadId,
          ordinal: 1,
          status: "completed",
          providerThreadId: ptA,
          requestedAt: t(10),
          startedAt: t(10),
          completedAt: t(20),
        });
        const r2Other = makeRun({
          id: "r2-other-provider",
          threadId,
          ordinal: 2,
          status: "completed",
          providerThreadId: ptB,
          requestedAt: t(30),
          startedAt: t(30),
          completedAt: t(40),
        });
        const attempt1 = {
          id: RunAttemptId.make("attempt:r1-deferred-status"),
          runId: r1Deferred.id,
          threadId,
          attemptOrdinal: 1,
          providerInstanceId: PROVIDER_A,
          providerThreadId: ptA,
          providerTurnId: ProviderTurnId.make("pturn:1"),
          reason: "initial" as const,
          rootNodeId: NodeId.make("node:r1"),
          status: "completed" as const,
          startedAt: t(10),
          completedAt: t(20),
        };
        const turn1Deferred = {
          id: ProviderTurnId.make("pturn:1"),
          providerThreadId: ptA,
          nodeId: NodeId.make("node:r1"),
          runAttemptId: attempt1.id,
          nativeTurnRef: null,
          ordinal: 1,
          status: "completed" as const,
          contextDeferred: true as const,
          startedAt: t(10),
          completedAt: t(20),
        };

        const history = ContextHandoffService.providerThreadHistory(
          {
            runs: [r1Deferred, r2Other],
            attempts: [attempt1],
            providerTurns: [turn1Deferred],
          },
          ptA,
          r1Deferred,
          true,
        );
        assert.equal(history?.targetLastDeliveredOrdinal, 1);
        assert.equal(history?.targetLastDeliveredAt, null);

        const thread = makeThread({ id: threadId });
        const store = {
          getForkSourceRunIds: () => Effect.succeed([]),
          getThreadRecords: () =>
            Effect.succeed({
              thread,
              runs: [r1Deferred, r2Other],
              attempts: [attempt1],
              turnItems: [],
            }) as never,
          getProviderSwitchHistory: () => Effect.succeed([]),
          getThreadUserAsks: () =>
            Effect.succeed([
              makeAsk({
                id: "ask-before-r2",
                threadId,
                runId: null,
                text: "BEFORE_BOUNDARY_FEEDBACK",
                createdAt: t(25),
              }),
              makeAsk({
                id: "ask-after-r2",
                threadId,
                runId: null,
                text: "AFTER_R2_FEEDBACK",
                createdAt: t(45),
              }),
            ]),
        };

        const deltaUnbounded = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1Deferred, r2Other],
          contextBoundary: 0,
          needsFullContext: false,
          ...history,
          throughOrdinal: 2,
        });
        assert.deepEqual(
          deltaUnbounded.asks.map((ask) => ask.text),
          ["BEFORE_BOUNDARY_FEEDBACK", "AFTER_R2_FEEDBACK"],
        );

        const deltaBounded = yield* ContextHandoffService.selectThreadHandoffHistory(store, {
          thread,
          runs: [r1Deferred, r2Other],
          contextBoundary: 2,
          needsFullContext: false,
          ...history,
          throughOrdinal: 2,
        });
        assert.deepEqual(
          deltaBounded.asks.map((ask) => ask.text),
          ["AFTER_R2_FEEDBACK"],
        );
      }),
  );
});
