import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  DEFAULT_SERVER_SETTINGS,
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  TextGenerationError,
  ThreadId,
  type ModelSelection,
  type OrchestrationV2DomainEvent,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as ThreadIntelService from "./ThreadIntelService.ts";

const providerInstanceId = ProviderInstanceId.make("claude");
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 7, 12, minute));

function makeTestLayer(
  generateReply: (
    prompt: string,
    modelSelection: ModelSelection,
  ) => Effect.Effect<{ readonly transcription: string }, TextGenerationError>,
  options?: {
    readonly getSettings?: () => ServerSettingsValue;
  },
) {
  const mockSettings = Layer.succeed(ServerSettings.ServerSettingsService, {
    getSettings: Effect.sync(() => options?.getSettings?.() ?? DEFAULT_SERVER_SETTINGS),
    updateSettings: () => Effect.die("unused"),
    streamChanges: undefined as never,
    managedPolicy: undefined,
  } as unknown as ServerSettings.ServerSettingsService["Service"]);

  const mockProviders = Layer.succeed(ProviderRegistry.ProviderRegistry, {
    getProviders: Effect.succeed([]),
  } as unknown as ProviderRegistry.ProviderRegistry["Service"]);

  const mockTextGen = Layer.succeed(TextGeneration.TextGeneration, {
    generateCommitMessage: () => Effect.die("unused"),
    generatePrContent: () => Effect.die("unused"),
    generateBranchName: () => Effect.die("unused"),
    generateThreadTitle: () => Effect.die("unused"),
    generateReviewGuide: () => Effect.die("unused"),
    generateTranscriptionPostProcessing: (input) =>
      generateReply(input.prompt, input.modelSelection),
  });

  return Layer.mergeAll(
    ThreadIntelService.layer.pipe(
      Layer.provide(Layer.mergeAll(mockSettings, mockProviders, mockTextGen)),
    ),
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
    ProjectStore.layer,
  ).pipe(Layer.provideMerge(SqlitePersistence.layerMemory), Layer.provideMerge(NodeServices.layer));
}

const seedWorkspace = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projectId = ProjectId.make("proj-elements");

  yield* projects.apply({
    sequence: 0,
    eventId: EventId.make("proj-create"),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: DateTime.formatIso(at(0)),
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "elements",
      workspaceRoot: "/work/elements",
      defaultModelSelection: null,
      scripts: [],
      createdAt: DateTime.formatIso(at(0)),
      updatedAt: DateTime.formatIso(at(0)),
    },
  });

  const threads: Array<{
    id: string;
    title: string;
    userMsg: string;
    assistantMsg: string;
    settled?: boolean;
  }> = [
    {
      id: "t-search-ux",
      title: "Elements Search Bar Redesign",
      userMsg: "Make the search bar support fuzzy finding and LLM search.",
      assistantMsg: "Designed fuzzy fallback plus Ask AI inside the sidebar and mobile composer.",
    },
    {
      id: "t-diamonds",
      title: "Diamonds in the Rough Audit",
      userMsg: "Scan last week's threads for overlooked high-leverage ideas.",
      assistantMsg: "Surfaced 15 forgotten velocity diamonds and ranked them by leverage.",
      settled: true,
    },
    {
      id: "t-voice",
      title: "120fps Voice Orb and Liquid Glass",
      userMsg: "Optimize the voice call orb animations on Android.",
      assistantMsg: "Moved animation transforms to Reanimated worklets at 120fps.",
    },
  ];

  let seq = 1;
  for (const item of threads) {
    const threadId = ThreadId.make(item.id);
    const createdAt = at(seq);
    const created: OrchestrationV2DomainEvent = {
      id: EventId.make(`ev-${seq++}`),
      type: "thread.created",
      threadId,
      providerInstanceId,
      occurredAt: createdAt,
      payload: {
        createdBy: "user",
        creationSource: "web",
        id: threadId,
        projectId,
        title: item.title,
        providerInstanceId,
        modelSelection: { instanceId: providerInstanceId, model: "claude-haiku-5-5" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "staging",
        worktreePath: null,
        linkedPullRequest: null,
        branchPullRequest: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdAt,
        updatedAt: createdAt,
        archivedAt: null,
        settledOverride: item.settled ? "settled" : null,
        settledAt: item.settled ? at(seq + 10) : null,
        lastVisitedAt: null,
        deletedAt: null,
      },
    };
    yield* projections.apply(created);

    const userAt = at(seq);
    yield* projections.apply({
      id: EventId.make(`ev-${seq++}`),
      type: "message.updated",
      threadId,
      providerInstanceId,
      occurredAt: userAt,
      payload: {
        createdBy: "user",
        creationSource: "web",
        id: MessageId.make(`u-${item.id}`),
        threadId,
        runId: null,
        nodeId: null,
        role: "user",
        text: item.userMsg,
        attachments: [],
        streaming: false,
        createdAt: userAt,
        updatedAt: userAt,
      },
    });

    const assistantAt = at(seq);
    yield* projections.apply({
      id: EventId.make(`ev-${seq++}`),
      type: "message.updated",
      threadId,
      providerInstanceId,
      occurredAt: assistantAt,
      payload: {
        createdBy: "agent",
        creationSource: "provider",
        id: MessageId.make(`a-${item.id}`),
        threadId,
        runId: null,
        nodeId: null,
        role: "assistant",
        text: item.assistantMsg,
        attachments: [],
        streaming: false,
        createdAt: assistantAt,
        updatedAt: assistantAt,
      },
    });
  }
});

it.effect(
  "askSearch uses LLM reranking over real SQLite threads and caches identical queries",
  () => {
    let llmCalls = 0;
    const layer = makeTestLayer((prompt) => {
      llmCalls += 1;
      assert.include(prompt, "t-search-ux");
      assert.include(prompt, "t-diamonds");
      return Effect.succeed({
        transcription: [
          "SUMMARY: Your fuzzy search and AI finder work is in Elements Search Bar Redesign.",
          "TOPIC: elements search ux",
          "MATCH: t-search-ux | 0.96 | Directly discusses fuzzy finding and LLM search inside the search bar.",
        ].join("\n"),
      });
    });

    return Effect.gen(function* () {
      yield* seedWorkspace;
      const intel = yield* ThreadIntelService.ThreadIntelService;

      const first = yield* intel.askSearch({
        query: "the conversation about asking an llm to find threads",
        limit: 5,
      });
      assert.strictEqual(first.mode, "llm");
      assert.strictEqual(first.totalThreadsScanned, 3);
      assert.strictEqual(first.matches.length, 1);
      assert.strictEqual(first.matches[0]!.threadId, "t-search-ux");
      assert.strictEqual(llmCalls, 1);

      // Repeat identical query should hit in-memory cache with 0 additional LLM calls.
      const second = yield* intel.askSearch({
        query: "the conversation about asking an llm to find threads",
        limit: 5,
      });
      assert.strictEqual(second.matches[0]!.threadId, "t-search-ux");
      assert.strictEqual(llmCalls, 1);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("askSearch degrades cleanly to fuzzy_fallback when TextGeneration fails", () => {
  const layer = makeTestLayer(() =>
    Effect.fail(
      new TextGenerationError({
        operation: "generateTranscriptionPostProcessing",
        detail: "Simulated quota exhaustion",
      }),
    ),
  );

  return Effect.gen(function* () {
    yield* seedWorkspace;
    const intel = yield* ThreadIntelService.ThreadIntelService;

    const res = yield* intel.askSearch({
      query: "lqd gls voice orb",
      limit: 5,
    });
    assert.strictEqual(res.mode, "fuzzy_fallback");
    assert.include(res.fallbackReason ?? "", "quota exhaustion");
    assert.isAtLeast(res.matches.length, 1);
    assert.strictEqual(res.matches[0]!.threadId, "t-voice");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "topicInsights respects includeThreadIds and excludeThreadIds context manipulation",
  () => {
    let capturedPrompt = "";
    const layer = makeTestLayer((prompt) => {
      capturedPrompt = prompt;
      return Effect.succeed({
        transcription: [
          "HEALTH: ready_to_consolidate",
          "SUMMARY: Search UX and Diamonds workflows reinforce each other.",
          "THREAD: t-search-ux | core | in_progress | pin_now | Fuzzy + AI search in bar | Top priority",
          "THREAD: t-diamonds | supporting | shipping | revisit_diamond | 15 velocity diamonds mined | Reusable rubric",
          "DIAMOND: One-tap topic consolidation | 9.0 | low | ready_to_wire | t-search-ux,t-diamonds | Bridge search into PM studio | Scan last week's threads | Build one-tap PM bridge",
          "PRIORITY: P0 | Ship AI Search & PM Studio | t-search-ux,t-diamonds | Direct flow unlock | Wire end-to-end | Ship both surfaces",
        ].join("\n"),
      });
    });

    return Effect.gen(function* () {
      yield* seedWorkspace;
      const intel = yield* ThreadIntelService.ThreadIntelService;

      const res = yield* intel.topicInsights({
        topic: "search and diamonds",
        lens: "diamonds",
        includeThreadIds: [ThreadId.make("t-diamonds")],
        excludeThreadIds: [ThreadId.make("t-voice")],
      });

      assert.notInclude(capturedPrompt, "t-voice");
      assert.include(capturedPrompt, "t-diamonds");
      assert.strictEqual(res.mode, "llm");
      assert.strictEqual(res.healthSignal, "ready_to_consolidate");
      assert.deepStrictEqual(
        res.threads.map((t) => t.threadId),
        ["t-search-ux", "t-diamonds"],
      );
      assert.strictEqual(res.diamonds.length, 1);
      assert.strictEqual(res.priorities[0]!.tier, "P0");
      assert.include(res.masterBriefPrompt, "t-search-ux");
    }).pipe(Effect.provide(layer));
  },
);

it.effect("topicInsights ranks title-matched topic threads above casual body-only mentions", () => {
  const layer = makeTestLayer(() =>
    Effect.fail(
      new TextGenerationError({
        operation: "generateTranscriptionPostProcessing",
        detail: "fallback ranking check",
      }),
    ),
  );

  return Effect.gen(function* () {
    yield* seedWorkspace;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const projectId = ProjectId.make("proj-elements");
    const noisyThreadId = ThreadId.make("t-noisy-body");
    const createdAt = at(20);
    const noisyEvents: ReadonlyArray<OrchestrationV2DomainEvent> = [
      {
        id: EventId.make("e-noisy-1"),
        type: "thread.created",
        threadId: noisyThreadId,
        providerInstanceId,
        occurredAt: createdAt,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: noisyThreadId,
          projectId,
          title: "Portfolio Website Copy and Brand Story",
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "claude-haiku-5-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          linkedPullRequest: null,
          branchPullRequest: null,
          activeProviderThreadId: null,
          lineage: {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: noisyThreadId,
          },
          forkedFrom: null,
          createdAt,
          updatedAt: createdAt,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      },
      ...[1, 2, 3, 4].map((n): OrchestrationV2DomainEvent => ({
        id: EventId.make(`e-noisy-msg-${n}`),
        type: "message.updated",
        threadId: noisyThreadId,
        providerInstanceId,
        occurredAt: at(20 + n),
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: MessageId.make(`m-noisy-${n}`),
          threadId: noisyThreadId,
          runId: null,
          nodeId: null,
          role: "user",
          text: `Make the brand voice feel warm and crisp in section ${n}, voice consistency matters.`,
          attachments: [],
          streaming: false,
          createdAt: at(20 + n),
          updatedAt: at(20 + n),
        },
      })),
    ];
    for (const event of noisyEvents) {
      yield* projections.apply(event);
    }

    const intel = yield* ThreadIntelService.ThreadIntelService;
    const res = yield* intel.topicInsights({
      topic: "voice",
      lens: "pm_overview",
    });

    assert.strictEqual(res.threads[0]!.threadId, "t-voice");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "topicInsights retains forced includeThreadIds even when >400 newer threads exist and invalidates cache on newer updates",
  () => {
    let llmCalls = 0;
    const prompts: string[] = [];
    const layer = makeTestLayer((prompt) => {
      llmCalls += 1;
      prompts.push(prompt);
      return Effect.succeed({
        transcription: [
          "HEALTH: on_track",
          "SUMMARY: Forced ancient thread retained.",
          "THREAD: t-ancient-forced | core | stalled | pin_now | Ancient forced note | Retained past limit",
        ].join("\n"),
      });
    });

    return Effect.gen(function* () {
      yield* seedWorkspace;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const projectId = ProjectId.make("proj-elements");
      const ancientId = ThreadId.make("t-ancient-forced");
      const ancientAt = DateTime.makeUnsafe(Date.UTC(2025, 0, 1, 0, 0));

      yield* projections.apply({
        id: EventId.make("ev-ancient"),
        type: "thread.created",
        threadId: ancientId,
        providerInstanceId,
        occurredAt: ancientAt,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: ancientId,
          projectId,
          title: "Ancient Archived Idea",
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "claude-haiku-5-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          linkedPullRequest: null,
          branchPullRequest: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ancientId },
          forkedFrom: null,
          createdAt: ancientAt,
          updatedAt: ancientAt,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      });

      for (let i = 0; i < 405; i += 1) {
        const id = ThreadId.make(`t-bulk-${String(i).padStart(3, "0")}`);
        const ts = DateTime.makeUnsafe(Date.UTC(2026, 11, 8, 0, 0, i));
        yield* projections.apply({
          id: EventId.make(`ev-bulk-${i}`),
          type: "thread.created",
          threadId: id,
          providerInstanceId,
          occurredAt: ts,
          payload: {
            createdBy: "user",
            creationSource: "web",
            id,
            projectId,
            title: `Bulk thread ${i}`,
            providerInstanceId,
            modelSelection: { instanceId: providerInstanceId, model: "claude-haiku-5-5" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            linkedPullRequest: null,
            branchPullRequest: null,
            activeProviderThreadId: null,
            lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
            forkedFrom: null,
            createdAt: ts,
            updatedAt: ts,
            archivedAt: null,
            settledOverride: null,
            settledAt: null,
            lastVisitedAt: null,
            deletedAt: null,
          },
        });
      }

      const intel = yield* ThreadIntelService.ThreadIntelService;
      const first = yield* intel.topicInsights({
        topic: "ancient idea",
        includeThreadIds: [ancientId],
      });
      assert.strictEqual(llmCalls, 1);
      assert.include(prompts[0]!, "t-ancient-forced");
      assert.isTrue(first.threads.some((t) => t.threadId === "t-ancient-forced"));

      // Updating a non-forced thread must bump latestUpdatedAt and invalidate the cached synthesis.
      const bumpedAt = DateTime.makeUnsafe(Date.UTC(2026, 11, 9, 0, 0));
      yield* projections.apply({
        id: EventId.make("ev-bump-msg"),
        type: "message.updated",
        threadId: ThreadId.make("t-bulk-404"),
        providerInstanceId,
        occurredAt: bumpedAt,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: MessageId.make("m-bump"),
          threadId: ThreadId.make("t-bulk-404"),
          runId: null,
          nodeId: null,
          role: "user",
          text: "Fresh update after initial topic synthesis",
          attachments: [],
          streaming: false,
          createdAt: bumpedAt,
          updatedAt: bumpedAt,
        },
      });

      yield* intel.topicInsights({
        topic: "ancient idea",
        includeThreadIds: [ancientId],
      });
      assert.strictEqual(llmCalls, 2);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "askSearch cache distinguishes instanceId, options, and default settings while normalizing projectIds order",
  () => {
    let llmCalls = 0;
    const seenSelections: ModelSelection[] = [];
    let currentSettings: ServerSettingsValue = DEFAULT_SERVER_SETTINGS;

    const layer = makeTestLayer(
      (_prompt, selection) => {
        llmCalls += 1;
        seenSelections.push(selection);
        return Effect.succeed({
          transcription: [
            `SUMMARY: Answered by ${selection.instanceId}/${selection.model}`,
            "MATCH: t-search-ux | 0.9 | Search bar redesign.",
          ].join("\n"),
        });
      },
      { getSettings: () => currentSettings },
    );

    return Effect.gen(function* () {
      yield* seedWorkspace;
      const intel = yield* ThreadIntelService.ThreadIntelService;
      const projA = ProjectId.make("proj-elements");
      const projB = ProjectId.make("proj-other");

      const first = yield* intel.askSearch({
        query: "search bar",
        projectIds: [projA, projB],
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-a"),
          model: "shared-model",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      });
      assert.strictEqual(llmCalls, 1);
      assert.include(first.answerSummary, "claude-a/shared-model");

      // Reordered projectIds with identical selection must hit cache.
      yield* intel.askSearch({
        query: "search bar",
        projectIds: [projB, projA],
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-a"),
          model: "shared-model",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      });
      assert.strictEqual(llmCalls, 1);

      // Different instanceId with same model must NOT collide in cache.
      const secondInstance = yield* intel.askSearch({
        query: "search bar",
        projectIds: [projA, projB],
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-b"),
          model: "shared-model",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
      });
      assert.strictEqual(llmCalls, 2);
      assert.include(secondInstance.answerSummary, "claude-b/shared-model");

      // Different options with same instanceId + model must NOT collide in cache.
      yield* intel.askSearch({
        query: "search bar",
        projectIds: [projA, projB],
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-b"),
          model: "shared-model",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
      });
      assert.strictEqual(llmCalls, 3);

      // Changing default speech post-processing model in server settings must invalidate default cache entry.
      yield* intel.askSearch({ query: "search bar" });
      assert.strictEqual(llmCalls, 4);
      currentSettings = {
        ...DEFAULT_SERVER_SETTINGS,
        textGenerationModelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5-mini",
        },
      };
      const afterSettingChange = yield* intel.askSearch({ query: "search bar" });
      assert.strictEqual(llmCalls, 5);
      assert.include(afterSettingChange.answerSummary, "codex/gpt-5-mini");
      assert.strictEqual(seenSelections.length, 5);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "ranks matched candidates with a transitive comparator (adding an intermediate thread cannot invert higher-scoring hits)",
  () => {
    const runSubset = (keys: readonly ("a" | "b" | "c")[]) =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const intel = yield* ThreadIntelService.ThreadIntelService;
        const projectId = ProjectId.make("proj-sort");
        yield* projects.apply({
          sequence: 0,
          eventId: EventId.make("proj-sort-create"),
          aggregateKind: "project",
          aggregateId: projectId,
          occurredAt: DateTime.formatIso(at(0)),
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.created",
          payload: {
            projectId,
            title: "Sort",
            workspaceRoot: "/tmp/sort",
            defaultModelSelection: null,
            scripts: [],
            createdAt: DateTime.formatIso(at(0)),
            updatedAt: DateTime.formatIso(at(0)),
          },
        });

        // Adjacent fuzzyScore diffs are <= 0.01 while C - A > 0.01. A non-transitive epsilon
        // comparator lets TimSort keep [a, b, c] order (updated_at DESC), demoting C below A
        // even though C beats A without B.
        const specs = {
          a: { id: ThreadId.make("t-sort-a"), hits: 1, updated: at(30) },
          b: { id: ThreadId.make("t-sort-b"), hits: 2, updated: at(20) },
          c: { id: ThreadId.make("t-sort-c"), hits: 3, updated: at(10) },
        } as const;

        let seq = 1;
        for (const key of keys) {
          const spec = specs[key];
          yield* projections.apply({
            id: EventId.make(`ev-sort-${seq++}`),
            type: "thread.created",
            threadId: spec.id,
            providerInstanceId,
            occurredAt: at(1),
            payload: {
              createdBy: "user",
              creationSource: "web",
              id: spec.id,
              projectId,
              title: "alpha",
              providerInstanceId,
              modelSelection: { instanceId: providerInstanceId, model: "claude-haiku-5-5" },
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: "staging",
              worktreePath: null,
              linkedPullRequest: null,
              branchPullRequest: null,
              activeProviderThreadId: null,
              lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: spec.id },
              forkedFrom: null,
              createdAt: at(1),
              updatedAt: spec.updated,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
          });
          for (let i = 0; i < spec.hits; i += 1) {
            yield* projections.apply({
              id: EventId.make(`ev-sort-${seq++}`),
              type: "message.updated",
              threadId: spec.id,
              providerInstanceId,
              occurredAt: spec.updated,
              payload: {
                createdBy: "user",
                creationSource: "web",
                id: MessageId.make(`m-sort-${key}-${i}`),
                threadId: spec.id,
                runId: null,
                nodeId: null,
                role: "user",
                text: `alpha detail ${i}`,
                attachments: [],
                streaming: false,
                createdAt: spec.updated,
                updatedAt: spec.updated,
              },
            });
          }
        }

        return yield* intel.askSearch({ query: "alpha", limit: 10 });
      });

    return Effect.gen(function* () {
      const extractIds = (prompt: string) =>
        [...prompt.matchAll(/\[id=(t-sort-[abc])\]/g)].map((m) => m[1]);
      const observe = (keys: readonly ("a" | "b" | "c")[]) =>
        Effect.gen(function* () {
          let lastPrompt = "";
          const layer = makeTestLayer((prompt) => {
            lastPrompt = prompt;
            return Effect.succeed({
              transcription: "SUMMARY: ok\nMATCH: t-sort-c | 0.9 | top match",
            });
          });
          yield* runSubset(keys).pipe(Effect.provide(layer));
          return extractIds(lastPrompt);
        });

      const withoutB = yield* observe(["a", "c"]);
      const withB = yield* observe(["a", "b", "c"]);
      assert.deepStrictEqual(withoutB, ["t-sort-c", "t-sort-a"]);
      assert.isBelow(
        withB.indexOf("t-sort-c"),
        withB.indexOf("t-sort-a"),
        `expected t-sort-c ahead of t-sort-a even when intermediate t-sort-b is present, got ${JSON.stringify(withB)}`,
      );
    });
  },
);
