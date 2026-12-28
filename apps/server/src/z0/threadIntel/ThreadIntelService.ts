/**
 * Elements Thread Intelligence Service (`askSearch` semantic finder + `topicInsights` PM &
 * Diamonds-in-the-Rough synthesis over read-only SQLite projections and `TextGeneration`).
 */
import {
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  ThreadIntelError,
  type ModelSelection,
  type ThreadIntelAskSearchInput,
  type ThreadIntelAskSearchResult,
  type ThreadIntelLens,
  type ThreadIntelThreadStatus,
  type ThreadIntelTopicInsightsInput,
  type ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";
import { extractContentTokens, scoreFuzzyThreadCandidate } from "@t3tools/shared/fuzzyThreadSearch";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { buildSearchSnippet } from "../../orchestration-v2/ThreadSearch.ts";
import {
  indexedMessageCondition,
  MARKDOWN_LINK,
  messageSearchText,
} from "../../orchestration-v2/messageSearchIndex.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { withoutWebhookUrlToken } from "../../scheduledTasks/webhookUrlToken.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import {
  buildAskSearchPrompt,
  buildFallbackAskSearchResult,
  buildFallbackTopicInsightsResult,
  buildTopicInsightsPrompt,
  parseAskSearchOutput,
  parseTopicInsightsOutput,
  truncateExcerpt,
  type ThreadCorpusRecord,
} from "./threadIntelCodec.ts";

const MAX_THREADS_SCAN = 400;
const MAX_ASK_CANDIDATES_FOR_LLM = 55;
const MAX_TOPIC_CANDIDATES_FOR_LLM = 45;
const MAX_MESSAGE_HITS_SCAN = 2500;
const ASK_LLM_TIMEOUT_MS = 35_000;
const TOPIC_LLM_TIMEOUT_MS = 60_000;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 64;

const TokenList = Schema.fromJsonString(Schema.Array(Schema.String));

const ThreadOverviewRow = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  projectTitle: Schema.String,
  title: Schema.String,
  branch: Schema.NullOr(Schema.String),
  settledOverride: Schema.NullOr(Schema.String),
  snoozedUntil: Schema.NullOr(Schema.String),
  pinnedAt: Schema.NullOr(Schema.String),
  archivedAt: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  latestRunStatus: Schema.NullOr(Schema.String),
  runtimeStatus: Schema.NullOr(Schema.String),
  hasPendingApprovals: Schema.NullOr(Schema.Number),
  hasPendingUserInput: Schema.NullOr(Schema.Number),
  pullRequestsJson: Schema.NullOr(Schema.String),
  linkedPullRequestJson: Schema.NullOr(Schema.String),
  branchPullRequestJson: Schema.NullOr(Schema.String),
  messageCount: Schema.Number,
});

const ThreadMessagePreviewRow = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  role: Schema.String,
  text: Schema.String,
  createdAt: Schema.NullOr(Schema.String),
  rnAsc: Schema.Number,
  rnDesc: Schema.Number,
});

const MessageKeywordHitRow = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  text: Schema.String,
  createdAt: Schema.NullOr(Schema.String),
});

interface PrStats {
  readonly openPrCount: number;
  readonly mergedPrCount: number;
  readonly prTitles: ReadonlyArray<string>;
  readonly prSummary: string;
}

function parsePullRequestStats(row: typeof ThreadOverviewRow.Type): PrStats {
  const seen = new Set<string>();
  let openPrCount = 0;
  let mergedPrCount = 0;
  const prTitles: string[] = [];
  const summaryParts: string[] = [];

  const collect = (raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return;
    const obj = raw as Record<string, unknown>;
    const key =
      typeof obj.url === "string"
        ? obj.url
        : `${String(obj.repository ?? "")}#${String(obj.number ?? "")}`;
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    const state = typeof obj.state === "string" ? obj.state.toLowerCase() : "";
    if (state === "open") openPrCount += 1;
    else if (state === "merged") mergedPrCount += 1;
    const num = typeof obj.number === "number" ? `#${obj.number}` : "";
    const title = typeof obj.title === "string" ? obj.title.trim() : "";
    if (title) prTitles.push(title);
    if (num || title) {
      summaryParts.push(`${num}${state ? `(${state})` : ""}${title ? ` ${title}` : ""}`.trim());
    }
  };

  for (const jsonStr of [
    row.pullRequestsJson,
    row.linkedPullRequestJson,
    row.branchPullRequestJson,
  ]) {
    if (!jsonStr) continue;
    try {
      const parsed: unknown = JSON.parse(jsonStr);
      if (Array.isArray(parsed)) {
        for (const item of parsed) collect(item);
      } else {
        collect(parsed);
      }
    } catch {
      // Ignore malformed cached PR JSON
    }
  }

  return {
    openPrCount,
    mergedPrCount,
    prTitles,
    prSummary: summaryParts.slice(0, 4).join("; "),
  };
}

function resolveThreadStatus(
  row: typeof ThreadOverviewRow.Type,
  nowMs: number,
): ThreadIntelThreadStatus {
  if (row.archivedAt !== null) return "archived";
  if (row.snoozedUntil !== null) {
    const wakeMs = Date.parse(row.snoozedUntil);
    if (Number.isFinite(wakeMs) && wakeMs > nowMs) return "snoozed";
  }
  if (row.settledOverride === "settled") return "settled";
  if (
    row.runtimeStatus === "running" ||
    row.runtimeStatus === "waiting" ||
    row.runtimeStatus === "starting" ||
    row.runtimeStatus === "preparing" ||
    row.runtimeStatus === "queued"
  ) {
    return "working";
  }
  return "active";
}

function sanitizeMessageText(raw: string): string {
  return withoutWebhookUrlToken(raw.replace(MARKDOWN_LINK, "$2")).trim();
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue);
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    const normalized: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      normalized[key] = canonicalizeJsonValue(entryValue);
    }
    return normalized;
  }
  return value;
}

function serializeModelSelectionKey(selection: ModelSelection): string {
  return JSON.stringify({
    instanceId: selection.instanceId,
    model: selection.model,
    options: selection.options ? canonicalizeJsonValue(selection.options) : null,
  });
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

export class ThreadIntelService extends Context.Service<
  ThreadIntelService,
  {
    readonly askSearch: (
      input: ThreadIntelAskSearchInput,
    ) => Effect.Effect<ThreadIntelAskSearchResult, ThreadIntelError>;
    readonly topicInsights: (
      input: ThreadIntelTopicInsightsInput,
    ) => Effect.Effect<ThreadIntelTopicInsightsResult, ThreadIntelError>;
  }
>()("t3/z0/threadIntel/ThreadIntelService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;

  const askCache = yield* Ref.make(new Map<string, CacheEntry<ThreadIntelAskSearchResult>>());
  const topicCache = yield* Ref.make(new Map<string, CacheEntry<ThreadIntelTopicInsightsResult>>());

  const queryThreadOverviews = SqlSchema.findAll({
    Request: Schema.Struct({
      projectIds: Schema.NullOr(TokenList),
      includeSettled: Schema.Boolean,
      includeArchived: Schema.Boolean,
      forcedThreadIds: TokenList,
      excludedThreadIds: TokenList,
      limit: Schema.Number,
    }),
    Result: ThreadOverviewRow,
    execute: ({
      projectIds,
      includeSettled,
      includeArchived,
      forcedThreadIds,
      excludedThreadIds,
      limit,
    }) => sql`
      SELECT
        threads.thread_id AS "threadId",
        threads.project_id AS "projectId",
        projects.title AS "projectTitle",
        COALESCE(json_extract(threads.payload_json, '$.title'), 'Untitled thread') AS title,
        json_extract(threads.payload_json, '$.branch') AS branch,
        json_extract(threads.payload_json, '$.settledOverride') AS "settledOverride",
        json_extract(threads.payload_json, '$.snoozedUntil') AS "snoozedUntil",
        json_extract(threads.payload_json, '$.pinnedAt') AS "pinnedAt",
        threads.archived_at AS "archivedAt",
        COALESCE(json_extract(threads.payload_json, '$.createdAt'), threads.created_at) AS "createdAt",
        threads.updated_at AS "updatedAt",
        json_extract(threads.payload_json, '$.latestRun.status') AS "latestRunStatus",
        json_extract(threads.payload_json, '$.runtime.status') AS "runtimeStatus",
        CASE WHEN json_extract(threads.payload_json, '$.hasPendingApprovals') = 1 THEN 1 ELSE 0 END AS "hasPendingApprovals",
        CASE WHEN json_extract(threads.payload_json, '$.hasPendingUserInput') = 1 THEN 1 ELSE 0 END AS "hasPendingUserInput",
        json_extract(threads.payload_json, '$.pullRequests') AS "pullRequestsJson",
        json_extract(threads.payload_json, '$.linkedPullRequest') AS "linkedPullRequestJson",
        json_extract(threads.payload_json, '$.branchPullRequest') AS "branchPullRequestJson",
        (
          SELECT count(*)
          FROM orchestration_v2_projection_messages AS m
          WHERE m.thread_id = threads.thread_id
            AND m.streaming = 0
            AND m.role IN ('user', 'assistant')
        ) AS "messageCount"
      FROM orchestration_v2_projection_threads AS threads
      INNER JOIN projection_projects AS projects
        ON projects.project_id = threads.project_id
      WHERE threads.deleted_at IS NULL
        AND projects.deleted_at IS NULL
        AND json_extract(threads.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
        AND json_extract(threads.payload_json, '$.lineage.sideChat') IS NOT 1
        AND threads.thread_id NOT IN (SELECT value FROM json_each(${excludedThreadIds}))
        AND (
          threads.thread_id IN (SELECT value FROM json_each(${forcedThreadIds}))
          OR (
            (${includeArchived ? 1 : 0} = 1 OR threads.archived_at IS NULL)
            AND (${includeSettled ? 1 : 0} = 1 OR COALESCE(json_extract(threads.payload_json, '$.settledOverride'), '') <> 'settled')
            AND (${projectIds} IS NULL OR threads.project_id IN (SELECT value FROM json_each(${projectIds})))
          )
        )
      ORDER BY
        CASE
          WHEN threads.thread_id IN (SELECT value FROM json_each(${forcedThreadIds})) THEN 0
          ELSE 1
        END,
        threads.updated_at DESC
      LIMIT ${limit}
    `,
  });

  const queryThreadPreviews = SqlSchema.findAll({
    Request: Schema.Struct({ threadIds: TokenList }),
    Result: ThreadMessagePreviewRow,
    execute: ({ threadIds }) => sql`
      WITH ranked AS (
        SELECT
          messages.thread_id AS "threadId",
          messages.message_id AS "messageId",
          messages.role AS role,
          ${messageSearchText(sql)} AS text,
          messages.created_at AS "createdAt",
          ROW_NUMBER() OVER (
            PARTITION BY messages.thread_id, messages.role
            ORDER BY messages.created_at ASC, messages.rowid ASC
          ) AS "rnAsc",
          ROW_NUMBER() OVER (
            PARTITION BY messages.thread_id, messages.role
            ORDER BY messages.created_at DESC, messages.rowid DESC
          ) AS "rnDesc"
        FROM orchestration_v2_projection_messages AS messages
        WHERE messages.thread_id IN (SELECT value FROM json_each(${threadIds}))
          AND ${indexedMessageCondition(sql)}
          AND messages.message_id NOT LIKE 'async-answer:%'
      )
      SELECT "threadId", "messageId", role, text, "createdAt", "rnAsc", "rnDesc"
      FROM ranked
      WHERE (role = 'user' AND ("rnAsc" = 1 OR "rnDesc" = 1))
         OR (role = 'assistant' AND "rnDesc" = 1)
    `,
  });

  const queryKeywordHitsFts = SqlSchema.findAll({
    Request: Schema.Struct({
      ftsMatch: Schema.String,
      threadIds: TokenList,
      limit: Schema.Number,
    }),
    Result: MessageKeywordHitRow,
    execute: ({ ftsMatch, threadIds, limit }) => sql`
      SELECT
        messages.thread_id AS "threadId",
        messages.message_id AS "messageId",
        ${messageSearchText(sql)} AS text,
        messages.created_at AS "createdAt"
      FROM orchestration_v2_message_search
      INNER JOIN orchestration_v2_projection_messages AS messages
        ON messages.rowid = orchestration_v2_message_search.rowid
      WHERE orchestration_v2_message_search MATCH ${ftsMatch}
        AND messages.thread_id IN (SELECT value FROM json_each(${threadIds}))
        AND ${indexedMessageCondition(sql)}
        AND messages.message_id NOT LIKE 'async-answer:%'
      ORDER BY orchestration_v2_message_search.rowid DESC
      LIMIT ${limit}
    `,
  });

  const queryKeywordHitsScan = SqlSchema.findAll({
    Request: Schema.Struct({
      tokens: TokenList,
      threadIds: TokenList,
      limit: Schema.Number,
    }),
    Result: MessageKeywordHitRow,
    execute: ({ tokens, threadIds, limit }) => sql`
      SELECT
        messages.thread_id AS "threadId",
        messages.message_id AS "messageId",
        ${messageSearchText(sql)} AS text,
        messages.created_at AS "createdAt"
      FROM orchestration_v2_projection_messages AS messages
      WHERE messages.thread_id IN (SELECT value FROM json_each(${threadIds}))
        AND ${indexedMessageCondition(sql)}
        AND messages.message_id NOT LIKE 'async-answer:%'
        AND EXISTS (
          SELECT 1 FROM json_each(${tokens}) AS tok
          WHERE instr(lower(${messageSearchText(sql)}), tok.value) > 0
        )
      ORDER BY messages.rowid DESC
      LIMIT ${limit}
    `,
  });

  const readSql = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(
        (cause) =>
          new ThreadIntelError({
            message: "Failed to read threads for intelligence query.",
            cause,
          }),
      ),
    );

  const loadCorpus = Effect.fn("ThreadIntelService.loadCorpus")(function* (input: {
    readonly queryText: string;
    readonly projectIds: ReadonlyArray<ProjectId> | null;
    readonly includeSettled: boolean;
    readonly includeArchived: boolean;
    readonly forcedThreadIds: ReadonlyArray<ThreadId>;
    readonly excludedThreadIds: ReadonlyArray<ThreadId>;
    readonly nowMs: number;
  }) {
    const forcedSet = new Set<string>(input.forcedThreadIds);
    const tokens = extractContentTokens(input.queryText).slice(0, 8);
    const ftsTokens = tokens.filter((t) => Array.from(t).length >= 3);

    const { rows, previews, keywordHits } = yield* readSql(
      Effect.gen(function* () {
        const overviewRows = yield* queryThreadOverviews({
          projectIds: input.projectIds ? [...input.projectIds] : null,
          includeSettled: input.includeSettled,
          includeArchived: input.includeArchived,
          forcedThreadIds: [...input.forcedThreadIds],
          excludedThreadIds: [...input.excludedThreadIds],
          limit: MAX_THREADS_SCAN,
        });
        if (overviewRows.length === 0) {
          return { rows: overviewRows, previews: [], keywordHits: [] };
        }
        const ids = overviewRows.map((r) => r.threadId);
        const previewRows = yield* queryThreadPreviews({ threadIds: ids });

        let hits: ReadonlyArray<typeof MessageKeywordHitRow.Type> = [];
        if (ftsTokens.length > 0) {
          const hasFts = yield* sql`
            SELECT 1 FROM sqlite_master WHERE name = 'orchestration_v2_message_search'
          `;
          if (hasFts.length > 0) {
            // Relaxed OR across extracted content tokens so multi-word natural queries find threads
            // even when words are spread across different turns or only partially overlap.
            const ftsMatch = ftsTokens
              .map((token) => `"${token.replaceAll('"', '""')}"`)
              .join(" OR ");
            hits = yield* queryKeywordHitsFts({
              ftsMatch,
              threadIds: ids,
              limit: MAX_MESSAGE_HITS_SCAN,
            }).pipe(Effect.orElseSucceed(() => []));
          } else {
            hits = yield* queryKeywordHitsScan({
              tokens: ftsTokens,
              threadIds: ids,
              limit: MAX_MESSAGE_HITS_SCAN,
            }).pipe(Effect.orElseSucceed(() => []));
          }
        }
        return { rows: overviewRows, previews: previewRows, keywordHits: hits };
      }),
    );

    const previewMap = new Map<
      string,
      { firstUser: string; latestUser: string; latestAssistant: string }
    >();
    for (const p of previews) {
      const clean = sanitizeMessageText(p.text);
      if (!clean) continue;
      let entry = previewMap.get(p.threadId);
      if (!entry) {
        entry = { firstUser: "", latestUser: "", latestAssistant: "" };
        previewMap.set(p.threadId, entry);
      }
      if (p.role === "user") {
        if (p.rnAsc === 1) entry.firstUser = truncateExcerpt(clean, 300);
        if (p.rnDesc === 1) entry.latestUser = truncateExcerpt(clean, 260);
      } else if (p.role === "assistant" && p.rnDesc === 1) {
        entry.latestAssistant = truncateExcerpt(clean, 300);
      }
    }

    // Score message keyword hits per thread: count distinct matched tokens + hit volume + best snippet.
    const hitsByThread = new Map<
      string,
      {
        count: number;
        bestTokenOverlap: number;
        bestSnippet: string | null;
        bestMessageId: MessageId | null;
        distinctTokens: Set<string>;
      }
    >();

    for (const hit of keywordHits) {
      const clean = sanitizeMessageText(hit.text);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      let overlap = 0;
      let firstOffset = -1;
      let threadHits = hitsByThread.get(hit.threadId);
      if (!threadHits) {
        threadHits = {
          count: 0,
          bestTokenOverlap: 0,
          bestSnippet: null,
          bestMessageId: null,
          distinctTokens: new Set<string>(),
        };
        hitsByThread.set(hit.threadId, threadHits);
      }
      for (const tok of tokens) {
        const idx = lower.indexOf(tok);
        if (idx !== -1) {
          overlap += 1;
          threadHits.distinctTokens.add(tok);
          if (firstOffset === -1 || idx < firstOffset) firstOffset = idx;
        }
      }
      if (overlap === 0) continue;
      threadHits.count += 1;
      if (overlap > threadHits.bestTokenOverlap || threadHits.bestSnippet === null) {
        threadHits.bestTokenOverlap = overlap;
        threadHits.bestSnippet = buildSearchSnippet(clean, Math.max(0, firstOffset));
        threadHits.bestMessageId = hit.messageId;
      }
    }

    const records: ThreadCorpusRecord[] = rows.map((row) => {
      const pr = parsePullRequestStats(row);
      const preview = previewMap.get(row.threadId);
      const hit = hitsByThread.get(row.threadId);
      const previewText = [
        preview?.firstUser ?? "",
        preview?.latestUser ?? "",
        preview?.latestAssistant ?? "",
        hit?.bestSnippet ?? "",
      ]
        .filter(Boolean)
        .join(" ");

      const updatedMs = Date.parse(row.updatedAt);
      const activityAtMs = Number.isFinite(updatedMs) ? updatedMs : null;
      const metaFuzzy = scoreFuzzyThreadCandidate(
        input.queryText,
        {
          title: row.title,
          branch: row.branch,
          projectTitle: row.projectTitle,
          prTitles: pr.prTitles,
          activityAtMs,
        },
        input.nowMs,
      );
      const previewFuzzy =
        metaFuzzy === null && previewText.length > 0
          ? scoreFuzzyThreadCandidate(
              input.queryText,
              {
                title: "",
                previewText,
                activityAtMs,
              },
              input.nowMs,
            )
          : null;

      // Keep title/branch/PR matches firmly above body-only mentions so giant threads with casual
      // body occurrences never drown out threads actually titled around the topic.
      const msgCoverage = tokens.length > 0 && hit ? hit.distinctTokens.size / tokens.length : 0;
      const msgScore = hit
        ? Math.min(
            0.76,
            0.2 + 0.44 * msgCoverage ** 1.25 + Math.min(0.12, Math.log2(hit.count + 1) * 0.04),
          )
        : 0;
      const metaScore = metaFuzzy?.score ?? 0;
      const bodyOnlyScore = Math.max(msgScore, (previewFuzzy?.score ?? 0) * 0.72);
      const combinedScore = metaScore > 0 ? metaScore * 1.18 + msgScore * 0.35 : bodyOnlyScore;

      return {
        threadId: row.threadId,
        projectId: row.projectId,
        projectTitle: row.projectTitle,
        title: row.title,
        branch: row.branch,
        status: resolveThreadStatus(row, input.nowMs),
        pinned: row.pinnedAt !== null,
        updatedAt: row.updatedAt,
        createdAt: row.createdAt,
        latestRunStatus: row.latestRunStatus,
        hasPendingApprovals: row.hasPendingApprovals === 1,
        hasPendingUserInput: row.hasPendingUserInput === 1,
        openPrCount: pr.openPrCount,
        mergedPrCount: pr.mergedPrCount,
        prSummary: pr.prSummary,
        messageCount: row.messageCount,
        firstUserMessage: preview?.firstUser ?? "",
        latestUserMessage: preview?.latestUser ?? "",
        latestAssistantMessage: preview?.latestAssistant ?? "",
        hitSnippet: hit?.bestSnippet ?? null,
        hitMessageId: hit?.bestMessageId ?? null,
        hitCount: hit?.count ?? 0,
        fuzzyScore: combinedScore,
        forcedInclude: forcedSet.has(row.threadId),
      };
    });

    // Rank forced includes first, then bucketed combined relevance score, then newest activity.
    records.sort((a, b) => {
      if (Boolean(a.forcedInclude) !== Boolean(b.forcedInclude)) {
        return a.forcedInclude ? -1 : 1;
      }
      const scoreBucketDiff = Math.round(b.fuzzyScore * 100) - Math.round(a.fuzzyScore * 100);
      if (scoreBucketDiff !== 0) {
        return scoreBucketDiff;
      }
      return b.updatedAt.localeCompare(a.updatedAt) || a.threadId.localeCompare(b.threadId);
    });

    let latestUpdatedAt = "";
    for (const row of rows) {
      if (row.updatedAt > latestUpdatedAt) {
        latestUpdatedAt = row.updatedAt;
      }
    }

    return {
      records,
      latestUpdatedAt,
    };
  });

  const resolveModelSelection = Effect.fn("ThreadIntelService.resolveModelSelection")(function* (
    modelSelection: ModelSelection | undefined,
  ) {
    if (modelSelection) {
      return { _tag: "ok" as const, selection: modelSelection };
    }
    const settingsOutcome = yield* settingsService.getSettings.pipe(
      Effect.map((settings) => ({ _tag: "ok" as const, settings })),
      Effect.catch((error) =>
        Effect.succeed({
          _tag: "err" as const,
          reason:
            error instanceof Error
              ? error.message
              : typeof error === "object" && error !== null && "message" in error
                ? String(
                    (error as { message?: unknown }).message ?? "Failed to read server settings.",
                  )
                : "Failed to read server settings.",
        }),
      ),
    );
    if (settingsOutcome._tag === "err") {
      return settingsOutcome;
    }
    const providers = yield* providerRegistry.getProviders;
    return {
      _tag: "ok" as const,
      selection: resolveSpeechPostProcessingModelSelection(settingsOutcome.settings, providers),
    };
  });

  const runLlmPrompt = Effect.fn("ThreadIntelService.runLlmPrompt")(function* (input: {
    readonly prompt: string;
    readonly modelSelection: ModelSelection;
    readonly timeoutMs: number;
  }) {
    const selection = input.modelSelection;
    const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-intel-" });
    const generated = yield* textGeneration
      .generateTranscriptionPostProcessing({
        cwd,
        prompt: input.prompt,
        modelSelection: selection,
      })
      .pipe(
        Effect.timeoutOption(input.timeoutMs),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.fail(
                new ThreadIntelError({
                  message: "AI thread intelligence request timed out.",
                }),
              ),
            onSome: Effect.succeed,
          }),
        ),
      );
    return {
      text: generated.transcription.trim(),
      modelLabel: selection.model,
    };
  }, Effect.scoped);

  const getCached = <T>(
    cacheRef: Ref.Ref<Map<string, CacheEntry<T>>>,
    key: string,
    nowMs: number,
  ) =>
    Ref.get(cacheRef).pipe(
      Effect.map((map) => {
        const entry = map.get(key);
        if (!entry || entry.expiresAtMs <= nowMs) return null;
        return entry.value;
      }),
    );

  const putCached = <T>(
    cacheRef: Ref.Ref<Map<string, CacheEntry<T>>>,
    key: string,
    value: T,
    nowMs: number,
  ) =>
    Ref.update(cacheRef, (map) => {
      const next = new Map(map);
      if (next.size >= CACHE_MAX_ENTRIES) {
        const oldest = next.keys().next().value;
        if (oldest !== undefined) next.delete(oldest);
      }
      next.set(key, { value, expiresAtMs: nowMs + CACHE_TTL_MS });
      return next;
    });

  const askSearch: ThreadIntelService["Service"]["askSearch"] = Effect.fn(
    "ThreadIntelService.askSearch",
  )(function* (input) {
    const startedMs = yield* Clock.currentTimeMillis;
    const limit = input.limit ?? 8;
    const includeSettled = input.includeSettled ?? true;
    const includeArchived = input.includeArchived ?? false;

    const { records, latestUpdatedAt } = yield* loadCorpus({
      queryText: input.query,
      projectIds: input.projectIds ?? null,
      includeSettled,
      includeArchived,
      forcedThreadIds: [],
      excludedThreadIds: [],
      nowMs: startedMs,
    });

    const resolvedModel = yield* resolveModelSelection(input.modelSelection);
    const cacheKey =
      resolvedModel._tag === "ok"
        ? [
            "ask",
            input.query.trim().toLowerCase(),
            [...(input.projectIds ?? [])].sort().join(","),
            String(includeSettled),
            String(includeArchived),
            String(limit),
            serializeModelSelectionKey(resolvedModel.selection),
            latestUpdatedAt,
            String(records.length),
          ].join("\0")
        : null;
    if (cacheKey !== null) {
      const cached = yield* getCached(askCache, cacheKey, startedMs);
      if (cached !== null) return cached;
    }

    if (records.length === 0) {
      const empty: ThreadIntelAskSearchResult = {
        query: input.query,
        mode: "fuzzy_fallback",
        modelLabel: null,
        answerSummary: "No threads exist in this scope yet.",
        matches: [],
        suggestedTopic: null,
        totalThreadsScanned: 0,
        fallbackReason: null,
        durationMs: Math.max(0, (yield* Clock.currentTimeMillis) - startedMs),
      };
      return empty;
    }

    // For typical workspaces (<= 55 threads), send EVERY thread so the LLM catches purely
    // conceptual matches even with zero overlapping keywords. For larger workspaces, take the
    // top relevance-ranked candidates plus the 15 most recent threads.
    const candidates =
      records.length <= MAX_ASK_CANDIDATES_FOR_LLM
        ? records
        : (() => {
            const picked = new Map<string, ThreadCorpusRecord>();
            for (const r of records.slice(0, MAX_ASK_CANDIDATES_FOR_LLM - 15)) {
              picked.set(r.threadId, r);
            }
            const byRecency = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            for (const r of byRecency) {
              if (picked.size >= MAX_ASK_CANDIDATES_FOR_LLM) break;
              picked.set(r.threadId, r);
            }
            return [...picked.values()];
          })();

    const prompt = buildAskSearchPrompt({ query: input.query, candidates, limit });
    const llmOutcome =
      resolvedModel._tag === "err"
        ? resolvedModel
        : yield* runLlmPrompt({
            prompt,
            modelSelection: resolvedModel.selection,
            timeoutMs: ASK_LLM_TIMEOUT_MS,
          }).pipe(
            Effect.map((ok) => ({ _tag: "ok" as const, ...ok })),
            Effect.catchCause((cause) =>
              Effect.succeed({
                _tag: "err" as const,
                reason:
                  cause.reasons
                    .map((r) =>
                      r._tag === "Fail"
                        ? String(
                            (r.error as { message?: string; detail?: string })?.detail ??
                              (r.error as { message?: string })?.message ??
                              r.error,
                          )
                        : "AI request failed",
                    )
                    .find(Boolean) ?? "AI provider unavailable.",
              }),
            ),
          );

    const finishedMs = yield* Clock.currentTimeMillis;
    let result: ThreadIntelAskSearchResult;
    if (llmOutcome._tag === "ok") {
      const parsed = parseAskSearchOutput(llmOutcome.text, candidates, {
        query: input.query,
        limit,
        modelLabel: llmOutcome.modelLabel,
        totalThreadsScanned: records.length,
        durationMs: finishedMs - startedMs,
      });
      result =
        parsed ??
        buildFallbackAskSearchResult({
          query: input.query,
          candidates,
          limit,
          totalThreadsScanned: records.length,
          fallbackReason: "AI returned an unreadable format; showing fuzzy matches.",
          durationMs: finishedMs - startedMs,
        });
    } else {
      result = buildFallbackAskSearchResult({
        query: input.query,
        candidates,
        limit,
        totalThreadsScanned: records.length,
        fallbackReason: llmOutcome.reason,
        durationMs: finishedMs - startedMs,
      });
    }

    if (result.mode === "llm" && cacheKey !== null) {
      yield* putCached(askCache, cacheKey, result, finishedMs);
    }
    return result;
  });

  const topicInsights: ThreadIntelService["Service"]["topicInsights"] = Effect.fn(
    "ThreadIntelService.topicInsights",
  )(function* (input) {
    const startedMs = yield* Clock.currentTimeMillis;
    const lens: ThreadIntelLens = input.lens ?? "pm_overview";
    const includeSettled = input.includeSettled ?? true;
    const includeArchived = input.includeArchived ?? false;
    const includeThreadIds = input.includeThreadIds ?? [];
    const excludeThreadIds = input.excludeThreadIds ?? [];

    const { records, latestUpdatedAt } = yield* loadCorpus({
      queryText: input.topic,
      projectIds: input.projectIds ?? null,
      includeSettled,
      includeArchived,
      forcedThreadIds: includeThreadIds,
      excludedThreadIds: excludeThreadIds,
      nowMs: startedMs,
    });

    const resolvedModel = yield* resolveModelSelection(input.modelSelection);
    const cacheKey =
      resolvedModel._tag === "ok"
        ? [
            "topic",
            input.topic.trim().toLowerCase(),
            lens,
            [...(input.projectIds ?? [])].sort().join(","),
            [...includeThreadIds].sort().join(","),
            [...excludeThreadIds].sort().join(","),
            String(includeSettled),
            String(includeArchived),
            serializeModelSelectionKey(resolvedModel.selection),
            latestUpdatedAt,
            String(records.length),
          ].join("\0")
        : null;
    if (cacheKey !== null) {
      const cached = yield* getCached(topicCache, cacheKey, startedMs);
      if (cached !== null) return cached;
    }

    const generatedAt = DateTime.formatIso(yield* DateTime.now);

    if (records.length === 0) {
      return buildFallbackTopicInsightsResult({
        topic: input.topic,
        lens,
        candidates: [],
        generatedAt,
        durationMs: Math.max(0, (yield* Clock.currentTimeMillis) - startedMs),
        totalThreadsScanned: 0,
        fallbackReason: "No threads found in this scope.",
      });
    }

    // For Topic PM mode, prioritize matching threads + user-pinned threads, and pad with recent
    // threads up to MAX_TOPIC_CANDIDATES_FOR_LLM so semantically related threads with different
    // wording are still discovered by the LLM.
    const matched = records.filter((r) => r.forcedInclude || r.fuzzyScore > 0 || r.hitCount > 0);
    const candidates =
      records.length <= MAX_TOPIC_CANDIDATES_FOR_LLM
        ? records
        : (() => {
            const picked = new Map<string, ThreadCorpusRecord>();
            for (const r of matched.slice(0, MAX_TOPIC_CANDIDATES_FOR_LLM - 10)) {
              picked.set(r.threadId, r);
            }
            const byRecency = [...records].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            for (const r of byRecency) {
              if (picked.size >= MAX_TOPIC_CANDIDATES_FOR_LLM) break;
              picked.set(r.threadId, r);
            }
            return [...picked.values()];
          })();

    const prompt = buildTopicInsightsPrompt({
      topic: input.topic,
      lens,
      candidates,
    });

    const llmOutcome =
      resolvedModel._tag === "err"
        ? resolvedModel
        : yield* runLlmPrompt({
            prompt,
            modelSelection: resolvedModel.selection,
            timeoutMs: TOPIC_LLM_TIMEOUT_MS,
          }).pipe(
            Effect.map((ok) => ({ _tag: "ok" as const, ...ok })),
            Effect.catchCause((cause) =>
              Effect.succeed({
                _tag: "err" as const,
                reason:
                  cause.reasons
                    .map((r) =>
                      r._tag === "Fail"
                        ? String(
                            (r.error as { message?: string; detail?: string })?.detail ??
                              (r.error as { message?: string })?.message ??
                              r.error,
                          )
                        : "AI synthesis failed",
                    )
                    .find(Boolean) ?? "AI provider unavailable.",
              }),
            ),
          );

    const finishedMs = yield* Clock.currentTimeMillis;
    const fallbackCandidates = matched.length > 0 ? matched : candidates.slice(0, 10);

    let result: ThreadIntelTopicInsightsResult;
    if (llmOutcome._tag === "ok") {
      const parsed = parseTopicInsightsOutput(llmOutcome.text, candidates, {
        topic: input.topic,
        lens,
        modelLabel: llmOutcome.modelLabel,
        generatedAt,
        durationMs: finishedMs - startedMs,
        totalThreadsScanned: records.length,
      });
      result =
        parsed ??
        buildFallbackTopicInsightsResult({
          topic: input.topic,
          lens,
          candidates: fallbackCandidates,
          generatedAt,
          durationMs: finishedMs - startedMs,
          totalThreadsScanned: records.length,
          fallbackReason: "AI returned an unreadable format; showing heuristic PM synthesis.",
        });
    } else {
      result = buildFallbackTopicInsightsResult({
        topic: input.topic,
        lens,
        candidates: fallbackCandidates,
        generatedAt,
        durationMs: finishedMs - startedMs,
        totalThreadsScanned: records.length,
        fallbackReason: llmOutcome.reason,
      });
    }

    if (result.mode === "llm" && cacheKey !== null) {
      yield* putCached(topicCache, cacheKey, result, finishedMs);
    }
    return result;
  });

  return ThreadIntelService.of({ askSearch, topicInsights });
});

export const layer = Layer.effect(ThreadIntelService, make);
