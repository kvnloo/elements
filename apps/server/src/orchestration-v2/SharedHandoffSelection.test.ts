import { assert, describe, it } from "@effect/vitest";
import { MessageId, ProjectId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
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
  readonly startedAt?: DateTime.Utc | null;
}): OrchestrationV2Run => ({
  id: RunId.make(input.id),
  threadId: input.threadId ?? ThreadId.make("thread:child"),
  ordinal: input.ordinal,
  status: input.status,
  providerInstanceId: PROVIDER_A,
  providerThreadId: null,
  modelSelection: { instanceId: PROVIDER_A, model: "gpt-5.4" },
  userMessageId: MessageId.make(`msg:${input.id}`),
  rootNodeId: `node:${input.id}` as OrchestrationV2Run["rootNodeId"],
  activeAttemptId: `attempt:${input.id}` as OrchestrationV2Run["activeAttemptId"],
  queuePosition: null,
  requestedAt: NOW,
  startedAt: input.startedAt === undefined ? NOW : input.startedAt,
  completedAt: null,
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
  createdAt: NOW,
  updatedAt: NOW,
});

const makeThread = (input: {
  readonly id: ThreadId;
  readonly forkedFrom?: OrchestrationV2AppThread["forkedFrom"];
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
  createdAt: NOW,
  updatedAt: NOW,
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
});
