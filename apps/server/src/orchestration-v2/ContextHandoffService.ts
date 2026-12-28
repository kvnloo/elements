import {
  isDeliveredProviderTurn,
  type MessageId,
  type NodeId,
  type OrchestrationV2AppThread,
  OrchestrationV2ContextHandoff,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2HistoricalMessage,
  type OrchestrationV2TurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  DEFAULT_HANDOFF_TOKEN_CAP,
  handoffTokenCapConfig,
  handoffByteCap,
  handoffCoverage,
  historicalMessage,
  renderHistory,
  selectHistory,
} from "@t3tools/provider-core/server/handoffBudget";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { createOrchestrationV2TurnItemVisibility } from "@t3tools/shared/orchestrationV2Timeline";
import { turnItemsSinceContextBoundary } from "./contextBoundary.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";

export class ContextHandoffPrepareError extends Schema.TaggedError<ContextHandoffPrepareError>()(
  "ContextHandoffPrepareError",
  {
    threadId: ThreadId,
    targetRunId: RunId,
    fromProviderThreadIds: Schema.Array(ProviderThreadId),
    toProviderThreadId: ProviderThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to prepare context handoff for run ${this.targetRunId} in thread ${this.threadId}.`;
  }
}

export const ContextHandoffServiceV2Error = Schema.Union([ContextHandoffPrepareError]);
export type ContextHandoffServiceV2Error = typeof ContextHandoffServiceV2Error.Type;

export interface ContextHandoffServiceV2Shape {
  readonly prepareLegacyImport: (input: {
    readonly threadId: ThreadId;
    readonly targetRunId: RunId;
    readonly toProviderThreadId: ProviderThreadId;
    readonly toProviderInstanceId: ProviderInstanceId;
    readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly createdAt: DateTime.Utc;
  }) => Effect.Effect<OrchestrationV2ContextHandoff, ContextHandoffServiceV2Error>;
  readonly prepareForkDelta: (input: {
    readonly sourceThreadId: ThreadId;
    readonly targetThreadId: ThreadId;
    readonly targetRunId: RunId;
    readonly transferId: OrchestrationV2ContextHandoff["transferId"];
    readonly fromProviderThreadIds: ReadonlyArray<ProviderThreadId>;
    readonly toProviderThreadId: ProviderThreadId;
    readonly fromProviderInstanceId: ProviderInstanceId;
    readonly toProviderInstanceId: ProviderInstanceId;
    readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
    readonly deltaItems: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly createdAt: DateTime.Utc;
  }) => Effect.Effect<OrchestrationV2ContextHandoff, ContextHandoffServiceV2Error>;
  readonly prepareProviderHandoff: (input: {
    readonly threadId: ThreadId;
    /** Thread the items came from, when it is not `threadId` (a fork's source). */
    readonly sourceThreadId?: ThreadId;
    readonly targetRunId: RunId;
    readonly transferId: OrchestrationV2ContextHandoff["transferId"];
    readonly fromProviderThreadIds: ReadonlyArray<ProviderThreadId>;
    readonly toProviderThreadId: ProviderThreadId;
    readonly fromProviderInstanceId: ProviderInstanceId;
    readonly toProviderInstanceId: ProviderInstanceId;
    readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
    readonly runs?: ReadonlyArray<OrchestrationV2Run>;
    readonly strategy: Extract<
      OrchestrationV2ContextHandoff["strategy"],
      "delta_since_target_last_seen" | "full_thread_summary"
    >;
    readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly asks?: ReadonlyArray<HandoffAsk>;
    readonly createdAt: DateTime.Utc;
  }) => Effect.Effect<OrchestrationV2ContextHandoff, ContextHandoffServiceV2Error>;
  /** Parent activity after the fork point, prepended to a side chat's first provider turn. */
  readonly prepareSideChatContext: (input: {
    readonly threadId: ThreadId;
    readonly parentThreadId: ThreadId;
    readonly targetRunId: RunId;
    readonly transferId: NonNullable<OrchestrationV2ContextHandoff["transferId"]>;
    readonly toProviderThreadId: ProviderThreadId;
    readonly fromProviderInstanceId: ProviderInstanceId;
    readonly toProviderInstanceId: ProviderInstanceId;
    readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
    readonly parentItems: ReadonlyArray<OrchestrationV2TurnItem>;
    readonly createdAt: DateTime.Utc;
  }) => Effect.Effect<OrchestrationV2ContextHandoff, ContextHandoffServiceV2Error>;
}

export class ContextHandoffServiceV2 extends Context.Service<
  ContextHandoffServiceV2,
  ContextHandoffServiceV2Shape
>()("t3/orchestration-v2/ContextHandoffService/ContextHandoffServiceV2") {}

function compactText(text: string, maxLength = 240): string {
  const compacted = text.replace(/\s+/g, " ").trim();
  if (compacted.length <= maxLength) {
    return compacted;
  }
  const end = maxLength - 3;
  const last = compacted.charCodeAt(end - 1);
  return `${compacted.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end)}...`;
}

export function visibleDeltaRunOrdinals(
  projection: { readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal">> },
  items: ReadonlyArray<Pick<OrchestrationV2TurnItem, "runId">>,
): OrchestrationV2ContextHandoff["coveredRunOrdinals"] {
  const ordinalByRunId = new Map(projection.runs.map((run) => [run.id, run.ordinal]));
  let from = Infinity;
  let to = -Infinity;
  for (const item of items) {
    const ordinal = item.runId === null ? undefined : ordinalByRunId.get(item.runId);
    if (ordinal === undefined) continue;
    from = Math.min(from, ordinal);
    to = Math.max(to, ordinal);
  }
  return from === Infinity ? { from: 1, to: 1 } : { from, to };
}

/** Drops rolled-back runs and cancelled queued messages, which are not part of the conversation. */
export function visibleConversationItems(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts">,
  items: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<OrchestrationV2TurnItem> {
  const visible = createOrchestrationV2TurnItemVisibility({
    runs: projection.runs,
    attempts: projection.attempts,
    items,
  });
  return items.filter(visible);
}

type ForkHistorySource = Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "attempts">;

export interface ForkHistory {
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly asks: ReadonlyArray<HandoffAsk>;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
}

/** Visible rows of `source`'s own runs through `throughRun` since its latest `/clear` boundary. */
const readOwnHistoryItems = Effect.fn("orchestrationV2.contextHandoff.readOwnHistoryItems")(
  function* (
    projectionStore: Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getForkSourceRunIds"> &
      Partial<Pick<ProjectionStoreV2Shape, "getThreadUserAsks">>,
    source: ForkHistorySource,
    throughRun: Pick<OrchestrationV2Run, "ordinal">,
    fork: OrchestrationV2AppThread,
    includeAsks = false,
  ) {
    const inheritedRunIds = fork.lineage.sideChat
      ? null
      : new Set(yield* projectionStore.getForkSourceRunIds(fork.id));
    const throughRuns = source.runs
      .filter((run) => run.ordinal <= throughRun.ordinal && (inheritedRunIds?.has(run.id) ?? true))
      .map((run) =>
        run.status === "rolled_back" && inheritedRunIds !== null
          ? {
              ...run,
              status: run.startedAt === null ? ("cancelled" as const) : ("completed" as const),
            }
          : run,
      );
    const { turnItems } = yield* projectionStore.getThreadRecords(source.thread.id, ["turnItems"], {
      turnItemRunIds: [
        ...throughRuns.map((run) => run.id),
        ...(source.thread.historyOrigin === "v1_import" ? [null] : []),
      ],
    });
    const bounded = turnItemsSinceContextBoundary({ runs: throughRuns, turnItems });
    const asks =
      includeAsks && projectionStore.getThreadUserAsks !== undefined
        ? yield* readUserAsks(
            { getThreadUserAsks: projectionStore.getThreadUserAsks },
            {
              threadId: source.thread.id,
              runs: throughRuns,
              fromOrdinal: bounded.boundary,
              throughOrdinal: throughRun.ordinal,
            },
          )
        : [];
    return {
      items: visibleConversationItems(
        { runs: throughRuns, attempts: source.attempts },
        bounded.turnItems,
      ),
      asks,
      runs: throughRuns,
      cleared: bounded.boundary > 0,
    };
  },
);

const readInheritedHistory = Effect.fn("orchestrationV2.contextHandoff.readInheritedHistory")(
  function* (
    projectionStore: Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getForkSourceRunIds"> &
      Partial<Pick<ProjectionStoreV2Shape, "getThreadUserAsks">>,
    thread: OrchestrationV2AppThread,
    includeAsks: boolean,
  ) {
    const segments: Array<ForkHistory> = [];
    const seen = new Set([thread.id]);
    let current = thread;
    while (
      current.forkedFrom?.type === "run" &&
      current.lineage.sideChat !== true &&
      !seen.has(current.forkedFrom.threadId)
    ) {
      const { threadId, runId } = current.forkedFrom;
      seen.add(threadId);
      const source = yield* projectionStore
        .getThreadRecords(threadId, ["runs", "attempts"])
        .pipe(Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(null) }));
      const forkRun = source?.runs.find((run) => run.id === runId);
      if (source === null || forkRun === undefined) break;
      const own = yield* readOwnHistoryItems(
        projectionStore,
        source,
        forkRun,
        current,
        includeAsks,
      );
      segments.unshift({ items: own.items, asks: own.asks, runs: own.runs });
      if (own.cleared) break;
      current = source.thread;
    }
    return {
      items: segments.flatMap((segment) => segment.items),
      asks: segments.flatMap((segment) => segment.asks),
      runs: segments.flatMap((segment) => segment.runs),
    } satisfies ForkHistory;
  },
);

/** History `thread` shows from its fork ancestors, oldest first. Side chats inherit no rows. */
export const readInheritedHandoffItems = Effect.fn(
  "orchestrationV2.contextHandoff.readInheritedHandoffItems",
)(function* (
  projectionStore: Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getForkSourceRunIds">,
  thread: OrchestrationV2AppThread,
) {
  return (yield* readInheritedHistory(projectionStore, thread, false)).items;
});

/** History and unitemized user asks `thread` inherits from its fork ancestors, oldest first. */
const readInheritedHandoffHistory = Effect.fn(
  "orchestrationV2.contextHandoff.readInheritedHandoffHistory",
)(function* (
  projectionStore: Pick<
    ProjectionStoreV2Shape,
    "getThreadRecords" | "getForkSourceRunIds" | "getThreadUserAsks"
  >,
  thread: OrchestrationV2AppThread,
) {
  return yield* readInheritedHistory(projectionStore, thread, true);
});

/** What a portable fork from `throughRun` of `source` carries: inherited rows, then its own. */
export const readForkHistoryItems = Effect.fn(
  "orchestrationV2.contextHandoff.readForkHistoryItems",
)(function* (
  projectionStore: Pick<ProjectionStoreV2Shape, "getThreadRecords" | "getForkSourceRunIds">,
  source: ForkHistorySource,
  throughRun: Pick<OrchestrationV2Run, "ordinal">,
  fork: OrchestrationV2AppThread,
) {
  const own = yield* readOwnHistoryItems(projectionStore, source, throughRun, fork);
  if (own.cleared) return own.items;
  return [...(yield* readInheritedHandoffItems(projectionStore, source.thread)), ...own.items];
});

/** What a portable fork carries: inherited items, asks, and runs (oldest first), then its own. */
export const readForkHistory = Effect.fn("orchestrationV2.contextHandoff.readForkHistory")(
  function* (
    projectionStore: Pick<
      ProjectionStoreV2Shape,
      "getThreadRecords" | "getForkSourceRunIds" | "getThreadUserAsks"
    >,
    source: ForkHistorySource,
    throughRun: Pick<OrchestrationV2Run, "ordinal">,
    fork: OrchestrationV2AppThread,
  ) {
    const own = yield* readOwnHistoryItems(projectionStore, source, throughRun, fork, true);
    if (own.cleared)
      return { items: own.items, asks: own.asks, runs: own.runs } satisfies ForkHistory;
    const inherited = yield* readInheritedHandoffHistory(projectionStore, source.thread);
    return {
      items: [...inherited.items, ...own.items],
      asks: [...inherited.asks, ...own.asks],
      runs: [...inherited.runs, ...own.runs],
    } satisfies ForkHistory;
  },
);

function summarizeDeltaItem(item: OrchestrationV2TurnItem): string | null {
  switch (item.type) {
    case "user_message":
      return `- User: ${compactText(item.text)}`;
    case "assistant_message":
      return `- Assistant: ${compactText(item.text)}`;
    case "command_execution":
      return `- Command: ${compactText(item.input)}`;
    case "file_change":
      return `- File change: ${compactText(item.changes?.length ? item.changes.map((change) => change.path).join(", ") : item.fileName)}`;
    case "checkpoint":
      return `- Checkpoint: ${item.files.length} files`;
    case "handoff":
      return `- Handoff: ${compactText(item.summary ?? item.strategy)}`;
    default:
      return null;
  }
}

function makeForkDeltaSummary(input: {
  readonly sourceThreadId: ThreadId;
  readonly targetThreadId: ThreadId;
  readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
  readonly deltaItems: ReadonlyArray<OrchestrationV2TurnItem>;
}): string {
  const itemLines = input.deltaItems.flatMap((item) => {
    const line = summarizeDeltaItem(item);
    return line === null ? [] : [line];
  });
  return [
    "Merge-back context from forked conversation.",
    `Source thread: ${input.sourceThreadId}`,
    `Target thread: ${input.targetThreadId}`,
    `Covered fork runs: ${input.coveredRunOrdinals.from}-${input.coveredRunOrdinals.to}`,
    "",
    "Fork delta:",
    ...(itemLines.length === 0 ? ["- No user-visible delta items."] : itemLines),
  ].join("\n");
}

const SIDE_CHAT_CONTEXT_MAX_CHARS = 8_000;

/** Oldest first; raw parent items are summarized only until the context cap is reached. */
export function makeSideChatContext(input: {
  readonly parentThreadId: ThreadId;
  readonly digest: ReadonlyArray<string | OrchestrationV2TurnItem>;
}): string {
  const framing =
    "You are in a side chat beside the main thread. The main thread may still be running in the same worktree. Answer the user's questions; do not continue or redo the main thread's task.";
  const header = "Main thread activity since this side chat's starting point:";
  const truncated = "- Earlier items truncated.";
  const footer = `Use t3_thread_read on thread ${input.parentThreadId} to see the main thread's live state.`;
  const kept: Array<string> = [];
  let omitted = false;
  // The cap covers the whole block, so the fixed lines are reserved before any digest line.
  let remaining =
    SIDE_CHAT_CONTEXT_MAX_CHARS - [framing, "", header, truncated, "", footer].join("\n").length;
  for (let index = input.digest.length - 1; index >= 0; index--) {
    const item = input.digest[index]!;
    const line = typeof item === "string" ? item : summarizeDeltaItem(item);
    if (line === null) continue;
    if (line.length + 1 > remaining) {
      omitted = true;
      break;
    }
    kept.unshift(line);
    remaining -= line.length + 1;
  }
  return [
    framing,
    ...(kept.length === 0 ? [] : ["", header, ...(omitted ? [truncated] : []), ...kept]),
    "",
    footer,
  ].join("\n");
}

/** Side chat context is prepended to the provider prompt, never replayed as budgeted history. */
export const isSideChatContextHandoff = (handoff: OrchestrationV2ContextHandoff): boolean =>
  handoff.strategy === "manual_context" && handoff.transferId != null;

function makeLegacyImportSummary(items: ReadonlyArray<OrchestrationV2TurnItem>): string {
  const sections = items.flatMap((item) => {
    switch (item.type) {
      case "user_message":
        return [{ label: "User", body: item.text }];
      case "assistant_message":
        return [{ label: "Assistant", body: item.text }];
      default:
        return [];
    }
  });
  const header =
    "Imported conversation history from before this thread ran here. Use it as context; do not repeat it unless the user asks.";
  const maxChars = 32_000;
  const selected: Array<string> = [];
  let remaining = maxChars - header.length - 2;
  for (const section of sections.toReversed()) {
    if (remaining <= 0) break;
    const fullSection = `${section.label}:\n${section.body}`;
    if (fullSection.length <= remaining) {
      selected.unshift(fullSection);
      remaining -= fullSection.length + 2;
      continue;
    }

    const prefix = `${section.label}:\n... `;
    const bodyBudget = remaining - prefix.length;
    if (bodyBudget <= 0) continue;

    const initialStart = section.body.length - bodyBudget;
    let bodyStart = Math.max(0, initialStart);
    if (
      bodyStart > 0 &&
      !/\s/.test(section.body[bodyStart - 1] ?? "") &&
      !/\s/.test(section.body[bodyStart] ?? "")
    ) {
      const nextWhitespace = section.body.slice(bodyStart).search(/\s/);
      if (nextWhitespace !== -1) {
        bodyStart += nextWhitespace;
      }
    }
    const codeUnitAtStart = section.body.charCodeAt(bodyStart);
    const codeUnitBeforeStart = section.body.charCodeAt(bodyStart - 1);
    if (
      codeUnitAtStart >= 0xdc00 &&
      codeUnitAtStart <= 0xdfff &&
      codeUnitBeforeStart >= 0xd800 &&
      codeUnitBeforeStart <= 0xdbff
    ) {
      bodyStart += 1;
    }
    const bodySuffix = section.body.slice(bodyStart).trimStart();
    if (bodySuffix.length === 0) continue;

    const suffix = `${prefix}${bodySuffix}`;
    selected.unshift(suffix);
    remaining -= suffix.length + 2;
  }
  return [header, ...selected].join("\n\n");
}

export type HandoffAsk = Pick<
  OrchestrationV2ConversationMessage,
  "id" | "threadId" | "runId" | "text" | "createdBy" | "createdAt"
>;

export type HandoffRunCandidate = Pick<
  OrchestrationV2Run,
  "id" | "ordinal" | "status" | "startedAt"
>;

/** Runs whose work reached a provider and belongs in conversation history. */
export function isHandoffSourceRun(run: HandoffRunCandidate): boolean {
  return (
    run.status === "completed" ||
    run.status === "waiting" ||
    run.status === "failed" ||
    run.status === "interrupted" ||
    // A queued request cancelled before it started never reached any provider.
    (run.status === "cancelled" && run.startedAt !== null)
  );
}

/**
 * Selects runs eligible for handoff history in `(afterOrdinal, throughOrdinal]` at or after
 * `contextBoundary`. `includeRunIds` opts in an active run being restarted (e.g., steer-switch).
 */
export function selectHandoffRuns<TRun extends HandoffRunCandidate>(
  runs: ReadonlyArray<TRun>,
  input: {
    readonly contextBoundary: number;
    readonly afterOrdinal?: number;
    readonly throughOrdinal: number;
    readonly includeRunIds?: ReadonlySet<RunId>;
  },
): ReadonlyArray<TRun> {
  const afterOrdinal = input.afterOrdinal ?? 0;
  return runs.filter(
    (run) =>
      run.ordinal >= input.contextBoundary &&
      run.ordinal > afterOrdinal &&
      run.ordinal <= input.throughOrdinal &&
      (isHandoffSourceRun(run) || (input.includeRunIds?.has(run.id) ?? false)),
  );
}

/** What a native provider thread already holds beyond the last run it kept on its own thread. */
export interface ProviderThreadHistory {
  /** Runs through this ordinal reached the thread. */
  readonly targetLastDeliveredOrdinal: number;
  /** The run a restart moved off the thread: its asks on these attempts are already there. */
  readonly cutRun?: {
    readonly runId: RunId;
    readonly rootNodeIds: ReadonlySet<NodeId>;
    readonly lastAttemptStartedAt: DateTime.Utc | null;
  };
}

/**
 * A steer that switches providers moves the whole run to the new provider, but the old native
 * thread still holds every request its cut turn received, plus the handoff that turn carried.
 * `lastRun` is the latest run still on the thread. `keepsCutTurns` is false for providers that can
 * lose a stopped request; resending may repeat an ask there, skipping it could lose one.
 */
export function providerThreadHistory(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns">,
  providerThreadId: ProviderThreadId,
  lastRun: Pick<OrchestrationV2Run, "ordinal"> | undefined,
  keepsCutTurns: boolean,
): ProviderThreadHistory | undefined {
  const delivered = new Set(
    projection.providerTurns
      .filter((turn) => turn.providerThreadId === providerThreadId && isDeliveredProviderTurn(turn))
      .map((turn) => turn.runAttemptId),
  );
  const cutRun = keepsCutTurns
    ? projection.runs.findLast(
        (run) =>
          run.ordinal > (lastRun?.ordinal ?? 0) &&
          run.providerThreadId !== providerThreadId &&
          projection.attempts.some(
            (attempt) => attempt.runId === run.id && delivered.has(attempt.id),
          ),
      )
    : undefined;
  if (cutRun === undefined) {
    return lastRun === undefined ? undefined : { targetLastDeliveredOrdinal: lastRun.ordinal };
  }
  const attempts = projection.attempts
    .filter((attempt) => attempt.runId === cutRun.id)
    .toSorted((left, right) => left.attemptOrdinal - right.attemptOrdinal);
  const lastCut = attempts.findLastIndex((attempt) => delivered.has(attempt.id));
  return {
    targetLastDeliveredOrdinal: cutRun.ordinal - 1,
    cutRun: {
      runId: cutRun.id,
      // Earlier attempts on other providers reached this thread in the cut turn's handoff.
      rootNodeIds: new Set(attempts.slice(0, lastCut + 1).map((attempt) => attempt.rootNodeId)),
      lastAttemptStartedAt: attempts[lastCut]!.startedAt,
    },
  };
}

/** Person-sent asks on live runs in `[fromOrdinal, throughOrdinal]` (plus runless asks from 0). */
export const readUserAsks = Effect.fn("orchestrationV2.contextHandoff.readUserAsks")(function* (
  projectionStore: Pick<ProjectionStoreV2Shape, "getThreadUserAsks">,
  input: {
    readonly threadId: ThreadId;
    readonly runs: ReadonlyArray<HandoffRunCandidate>;
    readonly fromOrdinal: number;
    readonly throughOrdinal: number;
    readonly includeRunIds?: ReadonlySet<RunId>;
  },
) {
  const stored = yield* projectionStore.getThreadUserAsks(input.threadId);
  const eligibleRunIds = new Set(
    selectHandoffRuns(input.runs, {
      contextBoundary: input.fromOrdinal,
      throughOrdinal: input.throughOrdinal,
      ...(input.includeRunIds === undefined ? {} : { includeRunIds: input.includeRunIds }),
    }).map((run) => run.id),
  );
  return stored.filter((ask) =>
    ask.runId === null ? input.fromOrdinal === 0 : eligibleRunIds.has(ask.runId),
  );
});

/** Shared history selection rule for provider switches, steer restarts, and resume recovery. */
export const selectThreadHandoffHistory = Effect.fn(
  "orchestrationV2.contextHandoff.selectThreadHandoffHistory",
)(function* (
  projectionStore: Pick<
    ProjectionStoreV2Shape,
    "getThreadRecords" | "getForkSourceRunIds" | "getThreadUserAsks"
  >,
  input: {
    readonly thread: OrchestrationV2AppThread;
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
    readonly contextBoundary: number;
    readonly needsFullContext: boolean;
    readonly targetLastDeliveredOrdinal?: number;
    readonly cutRun?: ProviderThreadHistory["cutRun"];
    readonly throughOrdinal: number;
    readonly includeRunIds?: ReadonlySet<RunId>;
    readonly includeLegacyImport?: boolean;
    readonly preloadedTurnItems?: ReadonlyArray<OrchestrationV2TurnItem>;
  },
) {
  const afterOrdinal = input.needsFullContext ? 0 : (input.targetLastDeliveredOrdinal ?? 0);
  const cutRun = input.needsFullContext ? undefined : input.cutRun;
  const coveredRuns = selectHandoffRuns(input.runs, {
    contextBoundary: input.contextBoundary,
    afterOrdinal,
    throughOrdinal: input.throughOrdinal,
    ...(input.includeRunIds === undefined ? {} : { includeRunIds: input.includeRunIds }),
  });
  const includeRootless = input.needsFullContext && input.contextBoundary === 0;
  const inherited =
    includeRootless && (coveredRuns.length > 0 || input.preloadedTurnItems !== undefined)
      ? yield* readInheritedHandoffHistory(projectionStore, input.thread)
      : null;
  const coveredRunIds = new Set(coveredRuns.map((run) => run.id));
  const includeLegacyItems =
    includeRootless &&
    (input.includeLegacyImport ?? true) &&
    (input.preloadedTurnItems !== undefined || input.thread.historyOrigin === "v1_import");
  const ownItems =
    input.preloadedTurnItems !== undefined
      ? input.preloadedTurnItems.filter((item) =>
          item.runId === null ? includeLegacyItems : coveredRunIds.has(item.runId),
        )
      : coveredRuns.length === 0
        ? []
        : (yield* projectionStore.getThreadRecords(input.thread.id, ["turnItems"], {
            turnItemRunIds: [
              ...(includeLegacyItems ? [null] : []),
              ...coveredRuns.map((run) => run.id),
            ],
          })).turnItems;
  const asksFromOrdinal = input.needsFullContext
    ? input.contextBoundary
    : Math.max(input.contextBoundary, afterOrdinal + 1);
  const asksThroughOrdinal =
    coveredRuns.length > 0 ? coveredRuns.at(-1)!.ordinal : input.throughOrdinal;
  const ownAsks =
    coveredRuns.length === 0 && input.preloadedTurnItems === undefined
      ? []
      : yield* readUserAsks(projectionStore, {
          threadId: input.thread.id,
          runs: coveredRuns,
          fromOrdinal: asksFromOrdinal,
          throughOrdinal: asksThroughOrdinal,
          ...(input.includeRunIds === undefined ? {} : { includeRunIds: input.includeRunIds }),
        });
  const fallbackFrom = Math.max(1, input.contextBoundary);
  const coveredRunOrdinals =
    coveredRuns.length > 0
      ? { from: coveredRuns[0]!.ordinal, to: coveredRuns.at(-1)!.ordinal }
      : { from: fallbackFrom, to: Math.max(fallbackFrom, input.throughOrdinal) };
  const heldMessageIds = new Set(
    ownItems.flatMap((item) =>
      item.type === "user_message" &&
      item.runId === cutRun?.runId &&
      item.nodeId !== null &&
      cutRun?.rootNodeIds.has(item.nodeId)
        ? [item.messageId]
        : [],
    ),
  );
  // Asks without a turn item are placed by when they were sent.
  const isHeld = (ask: HandoffAsk) =>
    heldMessageIds.has(ask.id) ||
    (cutRun !== undefined &&
      ask.runId === cutRun.runId &&
      cutRun.lastAttemptStartedAt !== null &&
      DateTime.isLessThanOrEqualTo(ask.createdAt, cutRun.lastAttemptStartedAt));
  return {
    coveredRuns,
    coveredRunOrdinals,
    strategy: input.needsFullContext
      ? ("full_thread_summary" as const)
      : ("delta_since_target_last_seen" as const),
    items: [
      ...(inherited?.items ?? []),
      ...ownItems.filter(
        (item) => item.type !== "user_message" || !heldMessageIds.has(item.messageId),
      ),
    ],
    asks: [...(inherited?.asks ?? []), ...ownAsks.filter((ask) => !isHeld(ask))],
    runs: inherited === null ? input.runs : [...inherited.runs, ...input.runs],
  };
});

/**
 * Merges person asks that never produced a `user_message` turn item (steers, async answers,
 * cancelled runs, runless feedback) into historical messages in chronological order.
 */
function withUserAsks(
  messages: ReadonlyArray<OrchestrationV2HistoricalMessage>,
  asks: ReadonlyArray<HandoffAsk>,
  itemIdFor: (messageId: MessageId) => TurnItemId,
  options?: {
    readonly runs?: ReadonlyArray<
      Pick<OrchestrationV2Run, "id" | "ordinal" | "status" | "userMessageId"> & {
        readonly threadId?: ThreadId;
      }
    >;
    readonly presentMessageIds?: ReadonlySet<MessageId>;
    readonly timestampByItemId?: ReadonlyMap<TurnItemId, number>;
  },
): ReadonlyArray<OrchestrationV2HistoricalMessage> {
  const presentItems = new Set(messages.map((message) => message.itemId));
  const presentMessages = new Set(options?.presentMessageIds);
  const runById = new Map(options?.runs?.map((run) => [run.id, run]));
  const threadRankById = new Map<ThreadId, number>();
  for (const run of options?.runs ?? []) {
    if (run.threadId !== undefined && !threadRankById.has(run.threadId)) {
      threadRankById.set(run.threadId, threadRankById.size);
    }
  }
  const rankOf = (run: { readonly threadId?: ThreadId }) =>
    run.threadId === undefined ? 0 : (threadRankById.get(run.threadId) ?? 0);
  const tsByItemId = new Map(options?.timestampByItemId);
  const merged = [...messages];
  for (const ask of asks) {
    const itemId = itemIdFor(ask.id);
    if (ask.createdBy !== "user" || presentItems.has(itemId) || presentMessages.has(ask.id))
      continue;
    presentItems.add(itemId);
    presentMessages.add(ask.id);
    const askMs = DateTime.toEpochMillis(ask.createdAt);
    tsByItemId.set(itemId, askMs);
    const run = ask.runId === null ? undefined : runById.get(ask.runId);
    const row: OrchestrationV2HistoricalMessage = {
      role: "user",
      text: ask.text,
      threadId: ask.threadId,
      runId: ask.runId,
      itemId,
      providerThreadId: null,
      status: "completed",
      kind: "user_message",
      createdBy: "user",
      messageId: ask.id,
      ...(run === undefined ? {} : { runStatus: run.status }),
    };
    const firstInRun = ask.runId === null ? -1 : merged.findIndex((m) => m.runId === ask.runId);
    if (firstInRun !== -1) {
      if (run?.userMessageId === ask.id) {
        merged.splice(firstInRun, 0, row);
      } else {
        const lastInRun = merged.findLastIndex((m) => m.runId === ask.runId);
        let insertAt = lastInRun + 1;
        for (let i = firstInRun; i <= lastInRun; i++) {
          const rowMs = tsByItemId.get(merged[i]!.itemId);
          if (rowMs !== undefined && rowMs > askMs) {
            insertAt = i;
            break;
          }
        }
        merged.splice(insertAt, 0, row);
      }
    } else if (run !== undefined) {
      const runRank = rankOf(run);
      const before = merged.findIndex((m) => {
        const other = m.runId === null ? undefined : runById.get(m.runId);
        if (other === undefined) return false;
        const otherRank = rankOf(other);
        return otherRank > runRank || (otherRank === runRank && other.ordinal > run.ordinal);
      });
      merged.splice(before === -1 ? merged.length : before, 0, row);
    } else {
      const before = merged.findIndex((m) => {
        const rowMs = tsByItemId.get(m.itemId);
        return rowMs !== undefined && rowMs > askMs;
      });
      merged.splice(before === -1 ? merged.length : before, 0, row);
    }
  }
  return merged;
}

const makeContextHandoffService = Effect.fn("orchestrationV2.ContextHandoffService.layer")(
  function* () {
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const historyBudget = handoffByteCap(
      yield* handoffTokenCapConfig.pipe(Effect.orElseSucceed(() => DEFAULT_HANDOFF_TOKEN_CAP)),
    );

    const prepareLegacyImport = Effect.fn("orchestrationV2.contextHandoff.prepareLegacyImport")(
      function* (input: {
        readonly threadId: ThreadId;
        readonly targetRunId: RunId;
        readonly toProviderThreadId: ProviderThreadId;
        readonly toProviderInstanceId: ProviderInstanceId;
        readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
        readonly createdAt: DateTime.Utc;
      }) {
        const handoffId = yield* idAllocator.allocate
          .contextHandoff({
            threadId: input.threadId,
            fromProviderInstanceId: ProviderInstanceId.make("legacy"),
            toProviderInstanceId: input.toProviderInstanceId,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ContextHandoffPrepareError({
                  threadId: input.threadId,
                  targetRunId: input.targetRunId,
                  fromProviderThreadIds: [],
                  toProviderThreadId: input.toProviderThreadId,
                  cause,
                }),
            ),
          );
        const coverage = handoffCoverage({ ...input, coveredRunOrdinals: { from: 1, to: 1 } });
        const selected = selectHistory({
          messages: input.items.flatMap((item) => {
            const message = historicalMessage(item);
            return message === null ? [] : [message];
          }),
          coverage,
          budget: historyBudget,
        });
        return {
          id: handoffId,
          transferId: null,
          threadId: input.threadId,
          targetRunId: input.targetRunId,
          fromProviderThreadIds: [],
          toProviderThreadId: input.toProviderThreadId,
          coveredRunOrdinals: { from: 1, to: 1 },
          strategy: "manual_context",
          status: "ready",
          summaryMessageId: null,
          summaryText: makeLegacyImportSummary(input.items),
          history: {
            messages: selected.messages,
            coverage,
            omittedItems: selected.omittedItems,
            omittedItemIds: selected.omittedItemIds,
            omittedAskThreadIds: selected.omittedAskThreadIds,
          },
          createdByProviderInstanceId: null,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        } satisfies OrchestrationV2ContextHandoff;
      },
    );

    const prepareForkDelta = Effect.fn("orchestrationV2.contextHandoff.prepareForkDelta")(
      function* (input: {
        readonly sourceThreadId: ThreadId;
        readonly targetThreadId: ThreadId;
        readonly targetRunId: RunId;
        readonly transferId: OrchestrationV2ContextHandoff["transferId"];
        readonly fromProviderThreadIds: ReadonlyArray<ProviderThreadId>;
        readonly toProviderThreadId: ProviderThreadId;
        readonly fromProviderInstanceId: ProviderInstanceId;
        readonly toProviderInstanceId: ProviderInstanceId;
        readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
        readonly deltaItems: ReadonlyArray<OrchestrationV2TurnItem>;
        readonly createdAt: DateTime.Utc;
      }) {
        const handoffId = yield* idAllocator.allocate
          .contextHandoff({
            threadId: input.targetThreadId,
            fromProviderInstanceId: input.fromProviderInstanceId,
            toProviderInstanceId: input.toProviderInstanceId,
          })
          .pipe(
            Effect.mapError(
              (cause) =>
                new ContextHandoffPrepareError({
                  threadId: input.targetThreadId,
                  targetRunId: input.targetRunId,
                  fromProviderThreadIds: Array.from(input.fromProviderThreadIds),
                  toProviderThreadId: input.toProviderThreadId,
                  cause,
                }),
            ),
          );
        const coverage = handoffCoverage({
          threadId: input.sourceThreadId,
          coveredRunOrdinals: input.coveredRunOrdinals,
          items: input.deltaItems,
        });
        const selected = selectHistory({
          messages: input.deltaItems.flatMap((item) => {
            const message = historicalMessage(item);
            return message === null ? [] : [message];
          }),
          coverage,
          budget: historyBudget,
        });
        return {
          id: handoffId,
          transferId: input.transferId,
          threadId: input.targetThreadId,
          targetRunId: input.targetRunId,
          fromProviderThreadIds: Array.from(input.fromProviderThreadIds),
          toProviderThreadId: input.toProviderThreadId,
          coveredRunOrdinals: input.coveredRunOrdinals,
          strategy: "fork_delta_summary",
          status: "ready",
          summaryMessageId: null,
          summaryText: makeForkDeltaSummary(input),
          history: {
            messages: selected.messages,
            coverage,
            omittedItems: selected.omittedItems,
            omittedItemIds: selected.omittedItemIds,
            omittedAskThreadIds: selected.omittedAskThreadIds,
          },
          createdByProviderInstanceId: null,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        } satisfies OrchestrationV2ContextHandoff;
      },
    );

    const prepareProviderHandoff = Effect.fn(
      "orchestrationV2.contextHandoff.prepareProviderHandoff",
    )(function* (input: {
      readonly threadId: ThreadId;
      readonly sourceThreadId?: ThreadId;
      readonly targetRunId: RunId;
      readonly transferId: OrchestrationV2ContextHandoff["transferId"];
      readonly fromProviderThreadIds: ReadonlyArray<ProviderThreadId>;
      readonly toProviderThreadId: ProviderThreadId;
      readonly fromProviderInstanceId: ProviderInstanceId;
      readonly toProviderInstanceId: ProviderInstanceId;
      readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
      readonly runs?: ReadonlyArray<OrchestrationV2Run>;
      readonly strategy: Extract<
        OrchestrationV2ContextHandoff["strategy"],
        "delta_since_target_last_seen" | "full_thread_summary"
      >;
      readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
      readonly asks?: ReadonlyArray<HandoffAsk>;
      readonly createdAt: DateTime.Utc;
    }) {
      const handoffId = yield* idAllocator.allocate
        .contextHandoff({
          threadId: input.threadId,
          fromProviderInstanceId: input.fromProviderInstanceId,
          toProviderInstanceId: input.toProviderInstanceId,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ContextHandoffPrepareError({
                threadId: input.threadId,
                targetRunId: input.targetRunId,
                fromProviderThreadIds: Array.from(input.fromProviderThreadIds),
                toProviderThreadId: input.toProviderThreadId,
                cause,
              }),
          ),
        );
      const runStatuses = new Map(input.runs?.map((run) => [run.id, run.status]));
      const coverage = handoffCoverage({
        ...input,
        threadId: input.sourceThreadId ?? input.threadId,
      });
      const fromItems = input.items.flatMap((item) => {
        const message = historicalMessage(item);
        return message === null
          ? []
          : [
              {
                ...message,
                ...(item.runId === null ? {} : { runStatus: runStatuses.get(item.runId) }),
              },
            ];
      });
      const selected = selectHistory({
        messages:
          input.asks === undefined
            ? fromItems
            : withUserAsks(
                fromItems,
                input.asks,
                (messageId) => idAllocator.derive.userTurnItem({ messageId }),
                {
                  ...(input.runs === undefined ? {} : { runs: input.runs }),
                  presentMessageIds: new Set(
                    input.items.flatMap((item) =>
                      item.type === "user_message" ? [item.messageId] : [],
                    ),
                  ),
                  timestampByItemId: new Map(
                    input.items.map((item) => [
                      item.id,
                      DateTime.toEpochMillis(item.startedAt ?? item.completedAt ?? item.updatedAt),
                    ]),
                  ),
                },
              ),
        coverage,
        budget: historyBudget,
      });
      return {
        id: handoffId,
        transferId: input.transferId,
        threadId: input.threadId,
        targetRunId: input.targetRunId,
        fromProviderThreadIds: Array.from(input.fromProviderThreadIds),
        toProviderThreadId: input.toProviderThreadId,
        coveredRunOrdinals: input.coveredRunOrdinals,
        strategy: input.strategy,
        status: "ready",
        summaryMessageId: null,
        summaryText: renderHistory(selected.messages, selected.context),
        history: {
          messages: selected.messages,
          coverage,
          omittedItems: selected.omittedItems,
          omittedItemIds: selected.omittedItemIds,
          omittedAskThreadIds: selected.omittedAskThreadIds,
        },
        createdByProviderInstanceId: null,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      } satisfies OrchestrationV2ContextHandoff;
    });

    const prepareSideChatContext = Effect.fn(
      "orchestrationV2.contextHandoff.prepareSideChatContext",
    )(function* (input: Parameters<ContextHandoffServiceV2Shape["prepareSideChatContext"]>[0]) {
      const handoffId = yield* idAllocator.allocate
        .contextHandoff({
          threadId: input.threadId,
          fromProviderInstanceId: input.fromProviderInstanceId,
          toProviderInstanceId: input.toProviderInstanceId,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ContextHandoffPrepareError({
                threadId: input.threadId,
                targetRunId: input.targetRunId,
                fromProviderThreadIds: [],
                toProviderThreadId: input.toProviderThreadId,
                cause,
              }),
          ),
        );
      return {
        id: handoffId,
        transferId: input.transferId,
        threadId: input.threadId,
        targetRunId: input.targetRunId,
        fromProviderThreadIds: [],
        toProviderThreadId: input.toProviderThreadId,
        coveredRunOrdinals: input.coveredRunOrdinals,
        strategy: "manual_context",
        status: "ready",
        summaryMessageId: null,
        summaryText: makeSideChatContext({
          parentThreadId: input.parentThreadId,
          digest: input.parentItems,
        }),
        createdByProviderInstanceId: null,
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      } satisfies OrchestrationV2ContextHandoff;
    });

    return ContextHandoffServiceV2.of({
      prepareLegacyImport,
      prepareForkDelta,
      prepareProviderHandoff,
      prepareSideChatContext,
    });
  },
);

export const layer: Layer.Layer<ContextHandoffServiceV2, never, IdAllocator.IdAllocatorV2> =
  Layer.effect(ContextHandoffServiceV2, makeContextHandoffService());
