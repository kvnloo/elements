// Hermes's state.db is read with node:sqlite's synchronous read-only API, like the run readers.
// @effect-diagnostics nodeBuiltinImport:off
/**
 * Multi-profile readers for Hermes conversations (gateway chats + GUI/TUI/CLI/local/kanban).
 * Uses indexed queries so scanning 2GB+ profile databases stays under a few milliseconds.
 * Verified against Hermes Agent 0.21.0 (state schema 32, 66-column sessions table).
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const DEFAULT_HERMES_PROFILE = "default";

/** Runs a read against one profile's state.db, read-only. Null when it cannot be opened or read. */
function withStateDb<A>(dbPath: string, read: (db: NodeSqlite.DatabaseSync) => A): A | null {
  let database: NodeSqlite.DatabaseSync;
  try {
    database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 5_000 });
  } catch {
    return null;
  }
  try {
    return read(database);
  } catch {
    return null;
  } finally {
    database.close();
  }
}

/**
 * Internal/background sources excluded from the conversation feed:
 * - `acp`: already represented as native T3 threads (avoid duplicates).
 * - `cron` / `webhook` / `msgraph_webhook`: mirrored by `HermesRunService`.
 * - `subagent` / `tool`: internal helper executions, not user conversations.
 */
const EXCLUDED_SOURCES = [
  "acp",
  "cron",
  "msgraph_webhook",
  "oneshot",
  "subagent",
  "tool",
  "webhook",
] as const;

const EXCLUDED_SQL = EXCLUDED_SOURCES.map((source) => `'${source}'`).join(", ");
const EXCLUDED_WITH_KANBAN_SQL = [...EXCLUDED_SOURCES, "kanban"]
  .map((source) => `'${source}'`)
  .join(", ");

const VISIBLE_ROLES = `('user', 'assistant', 'tool')`;
/** Longest user or assistant message text returned; the rest is cut with an ellipsis. */
export const HERMES_CHAT_MESSAGE_TEXT_MAX = 8_000;
const TOOL_LINE_MAX = 160;
const PREVIEW_MAX = 140;
const REPLY_TO_MAX = 160;
/** Unended sessions with activity within 10 minutes show as working/running. */
const ACTIVE_WINDOW_SECONDS = 10 * 60;

const PROFILE_KEY_PREFIX = "profile:";
const SESSION_ID_KEY_PREFIX = "session:";

export interface HermesProfileDb {
  readonly profile: string;
  readonly dbPath: string;
}

export interface HermesChatConversationRow {
  readonly sessionKey: string;
  readonly profile: string;
  readonly platform: string;
  readonly displayName: string | null;
  readonly title: string | null;
  readonly userName: string | null;
  readonly chatType: string | null;
  /** Seconds. */
  readonly lastActivityAt: number;
  readonly messageCount: number;
  readonly latestMessagePreview: string | null;
  readonly running: boolean;
}

export interface HermesChatMessageRow {
  readonly id: number;
  readonly sessionId: string;
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  readonly replyTo: string | null;
  readonly toolName: string | null;
  /** Seconds. */
  readonly timestamp: number;
}

export interface HermesChatTranscriptRows {
  readonly conversation: HermesChatConversationRow | null;
  /** Oldest first. */
  readonly messages: readonly HermesChatMessageRow[];
  readonly truncated: boolean;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nonEmptyText(value: unknown): string | null {
  const trimmed = text(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function seconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const REPLY_PREFIX = /^\[Replying to(?: your previous message)?: "([\s\S]*?)"\]\n\n/;
const NEW_MESSAGE_MARKER = "\n[New message]\n";

/**
 * What the person wrote, without the context the gateway adds for the model:
 * a `[Replying to: "…"]` pointer and, when the platform backfilled channel
 * history, everything before `[New message]`.
 */
export function cleanHermesGatewayUserText(raw: string): {
  readonly text: string;
  readonly replyTo: string | null;
} {
  let body = raw;
  let replyTo: string | null = null;
  const reply = REPLY_PREFIX.exec(body);
  if (reply) {
    replyTo = clip(oneLine(reply[1]!), REPLY_TO_MAX) || null;
    body = body.slice(reply[0].length);
  }
  const marker = body.lastIndexOf(NEW_MESSAGE_MARKER);
  if (marker >= 0) body = body.slice(marker + NEW_MESSAGE_MARKER.length);
  return { text: body.trim(), replyTo };
}

/**
 * Encodes a conversation's wire `sessionKey` with its owning profile so multiple Hermes profiles
 * can coexist in one unified feed without key collisions.
 */
export function encodeProfileSessionKey(profile: string, rawKey: string): string {
  if (profile === DEFAULT_HERMES_PROFILE && !rawKey.startsWith(PROFILE_KEY_PREFIX)) {
    return rawKey;
  }
  return `${PROFILE_KEY_PREFIX}${profile}:${rawKey}`;
}

export function decodeProfileSessionKey(encodedKey: string): {
  readonly profile: string;
  readonly rawKey: string;
} {
  if (encodedKey.startsWith(PROFILE_KEY_PREFIX)) {
    const rest = encodedKey.slice(PROFILE_KEY_PREFIX.length);
    const colon = rest.indexOf(":");
    if (colon > 0 && colon < rest.length - 1) {
      return {
        profile: rest.slice(0, colon),
        rawKey: rest.slice(colon + 1),
      };
    }
  }
  return { profile: DEFAULT_HERMES_PROFILE, rawKey: encodedKey };
}

/** Discovers the default Hermes `state.db` plus every `<home>/profiles/<name>/state.db`. */
export function discoverHermesProfileDbs(hermesHome: string): readonly HermesProfileDb[] {
  const results: HermesProfileDb[] = [];
  const defaultDb = NodePath.join(hermesHome, "state.db");
  if (NodeFS.existsSync(defaultDb)) {
    results.push({ profile: DEFAULT_HERMES_PROFILE, dbPath: defaultDb });
  }
  const profilesDir = NodePath.join(hermesHome, "profiles");
  try {
    const entries = NodeFS.readdirSync(profilesDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".") || entry.name === DEFAULT_HERMES_PROFILE) continue;
      const dbPath = NodePath.join(profilesDir, entry.name, "state.db");
      if (NodeFS.existsSync(dbPath)) {
        results.push({ profile: entry.name, dbPath });
      }
    }
  } catch {
    // Profiles dir is optional on single-profile installs.
  }
  return results.toSorted((a, b) => a.profile.localeCompare(b.profile));
}

function hermesToolCallNames(toolCalls: string | null): readonly string[] {
  if (!toolCalls) return [];
  try {
    const parsed: unknown = JSON.parse(toolCalls);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((call) => {
      const fn =
        typeof call === "object" && call !== null
          ? (call as { function?: unknown }).function
          : undefined;
      const name =
        typeof fn === "object" && fn !== null ? (fn as { name?: unknown }).name : undefined;
      return typeof name === "string" && name.trim().length > 0 ? [name.trim()] : [];
    });
  } catch {
    return [];
  }
}

function hermesChatMessageFrom(row: Record<string, unknown>): HermesChatMessageRow | null {
  const id = typeof row["id"] === "number" ? row["id"] : null;
  const sessionId = nonEmptyText(row["session_id"]);
  const role = text(row["role"]);
  const timestamp = seconds(row["timestamp"]);
  if (id === null || sessionId === null || timestamp === null) return null;
  if (role !== "user" && role !== "assistant" && role !== "tool") return null;

  // Skip hidden compression summaries or inactive replaced rows when present.
  if (row["_compressed_summary"] === 1 || row["active"] === 0) return null;

  const rawContent = text(row["content"]);
  if (role === "user") {
    const cleaned = cleanHermesGatewayUserText(rawContent);
    if (!cleaned.text) return null;
    return {
      id,
      sessionId,
      role: "user",
      text: clip(cleaned.text, HERMES_CHAT_MESSAGE_TEXT_MAX),
      replyTo: cleaned.replyTo,
      toolName: null,
      timestamp,
    };
  }

  if (role === "tool") {
    const toolName = nonEmptyText(row["tool_name"]) ?? "tool";
    const summary = oneLine(rawContent);
    return {
      id,
      sessionId,
      role: "tool",
      text: clip(summary ? `${toolName}: ${summary}` : toolName, TOOL_LINE_MAX),
      replyTo: null,
      toolName,
      timestamp,
    };
  }

  const trimmed = rawContent.trim();
  const calls = hermesToolCallNames(nonEmptyText(row["tool_calls"]));
  if (!trimmed && calls.length === 0) return null;
  if (!trimmed) {
    return {
      id,
      sessionId,
      role: "tool",
      text: clip(`Called ${calls.join(", ")}`, TOOL_LINE_MAX),
      replyTo: null,
      toolName: calls[0] ?? null,
      timestamp,
    };
  }

  return {
    id,
    sessionId,
    role: "assistant",
    text: clip(trimmed, HERMES_CHAT_MESSAGE_TEXT_MAX),
    replyTo: null,
    toolName: null,
    timestamp,
  };
}

function readLatestPreview(db: NodeSqlite.DatabaseSync, sessionId: string): string | null {
  const rows = db
    .prepare(
      `SELECT role, content FROM messages
       WHERE session_id = ? AND role IN ('user', 'assistant') AND content IS NOT NULL AND TRIM(content) != ''
       ORDER BY id DESC LIMIT 6`,
    )
    .all(sessionId) as unknown as ReadonlyArray<Record<string, unknown>>;
  for (const row of rows) {
    const raw = text(row["content"]);
    if (
      raw.startsWith("[CONTEXT COMPACTION") ||
      raw.startsWith("[IMPORTANT: The user launched this CLI session")
    ) {
      continue;
    }
    const cleaned = row["role"] === "user" ? cleanHermesGatewayUserText(raw).text : raw.trim();
    const compact = oneLine(cleaned);
    if (compact) return clip(compact, PREVIEW_MAX);
  }
  return null;
}

function parseOriginMeta(originJson: string): {
  readonly displayName: string | null;
  readonly userName: string | null;
  readonly chatType: string | null;
} {
  if (!originJson) return { displayName: null, userName: null, chatType: null };
  try {
    const parsed: unknown = JSON.parse(originJson);
    if (typeof parsed !== "object" || parsed === null) {
      return { displayName: null, userName: null, chatType: null };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      displayName: nonEmptyText(rec["chat_name"]) ?? nonEmptyText(rec["thread_name"]),
      userName: nonEmptyText(rec["user_name"]) ?? nonEmptyText(rec["username"]),
      chatType: nonEmptyText(rec["chat_type"]),
    };
  } catch {
    return { displayName: null, userName: null, chatType: null };
  }
}

function rowToConversation(
  db: NodeSqlite.DatabaseSync,
  profile: string,
  row: Record<string, unknown>,
  nowSeconds: number,
): HermesChatConversationRow | null {
  const sessionId = nonEmptyText(row["id"]);
  const platform = nonEmptyText(row["source"]);
  const lastActivityAt = seconds(row["activity"]);
  if (!sessionId || !platform || lastActivityAt === null) return null;

  const rawSessionKey = nonEmptyText(row["session_key"]);
  const canonicalRawKey = rawSessionKey ?? `${SESSION_ID_KEY_PREFIX}${sessionId}`;
  const sessionKey = encodeProfileSessionKey(profile, canonicalRawKey);
  const origin = parseOriginMeta(text(row["origin_json"]));
  const title = nonEmptyText(row["title"]);
  const displayName = origin.displayName ?? nonEmptyText(row["display_name"]);
  const userName = origin.userName ?? nonEmptyText(row["user_name"]);
  const chatType = origin.chatType ?? nonEmptyText(row["chat_type"]);
  const messageCount =
    typeof row["message_count"] === "number" && Number.isFinite(row["message_count"])
      ? Math.max(0, Math.floor(row["message_count"]))
      : 0;
  const endedAt = seconds(row["ended_at"]);
  const running = endedAt === null && nowSeconds - lastActivityAt <= ACTIVE_WINDOW_SECONDS;
  const latestMessagePreview = readLatestPreview(db, sessionId);

  return {
    sessionKey,
    profile,
    platform,
    displayName,
    title,
    userName,
    chatType,
    lastActivityAt,
    messageCount,
    latestMessagePreview,
    running,
  };
}

/**
 * Lists recent conversations from one Hermes profile's `state.db`, newest activity first.
 * Deduplicates multi-session keyed gateway threads by picking the newest session per `session_key`,
 * while also surfacing unkeyed GUI/TUI/CLI/local sessions via `session:<id>`.
 */
export function readHermesChatConversations(
  dbPath: string,
  options: {
    readonly profile?: string;
    readonly sinceSeconds: number;
    readonly limit: number;
    readonly includeKanban?: boolean;
    readonly nowSeconds: number;
  },
): readonly HermesChatConversationRow[] | null {
  const profile = options.profile ?? DEFAULT_HERMES_PROFILE;
  const excludedSql = options.includeKanban === false ? EXCLUDED_WITH_KANBAN_SQL : EXCLUDED_SQL;
  const nowSeconds = options.nowSeconds;

  return withStateDb(dbPath, (db) => {
    // Query a bounded superset sorted by effective activity so multi-session keyed chats dedupe cleanly.
    const fetchLimit = Math.min(options.limit * 4, 400);
    const rows = db
      .prepare(
        `SELECT s.*, COALESCE(s.last_activity_at, s.ended_at, s.started_at) AS activity
         FROM sessions AS s
         WHERE s.source NOT IN (${excludedSql})
           AND COALESCE(s.last_activity_at, s.ended_at, s.started_at) >= ?
           AND COALESCE(s.message_count, 0) > 0
           AND COALESCE(s.end_reason, '') != 'compression'
         ORDER BY activity DESC
         LIMIT ?`,
      )
      .all(options.sinceSeconds, fetchLimit) as unknown as ReadonlyArray<Record<string, unknown>>;

    const seenKeys = new Set<string>();
    const conversations: HermesChatConversationRow[] = [];
    for (const row of rows) {
      if (row["hidden"] === 1) continue;
      const conv = rowToConversation(db, profile, row, nowSeconds);
      if (!conv) continue;
      if (seenKeys.has(conv.sessionKey)) continue;
      seenKeys.add(conv.sessionKey);
      conversations.push(conv);
      if (conversations.length >= options.limit) break;
    }
    return conversations;
  });
}

function collectSessionChainIds(
  db: NodeSqlite.DatabaseSync,
  rawKey: string,
): ReadonlyArray<{ readonly id: string; readonly lastActivityAt: number }> {
  const isBareSession = rawKey.startsWith(SESSION_ID_KEY_PREFIX);
  const seedId = isBareSession ? rawKey.slice(SESSION_ID_KEY_PREFIX.length) : null;

  const query = isBareSession
    ? `
      WITH RECURSIVE chain(id) AS (
        SELECT s.id FROM sessions AS s WHERE s.id = ?
        UNION
        SELECT parent.id FROM sessions AS child
        JOIN chain ON child.id = chain.id
        JOIN sessions AS parent ON parent.id = child.parent_session_id
        WHERE parent.end_reason = 'compression'
        UNION
        SELECT child.id FROM sessions AS child
        JOIN chain ON child.parent_session_id = chain.id
        JOIN sessions AS parent ON parent.id = chain.id
        WHERE parent.end_reason = 'compression'
      )
      SELECT s.id AS id, COALESCE(s.last_activity_at, s.ended_at, s.started_at) AS activity
      FROM chain JOIN sessions AS s ON s.id = chain.id
    `
    : `
      WITH RECURSIVE chain(id) AS (
        SELECT s.id FROM sessions AS s WHERE s.session_key = ?
        UNION
        SELECT child.id FROM sessions AS child
        JOIN chain ON child.parent_session_id = chain.id
        JOIN sessions AS parent ON parent.id = chain.id
        WHERE parent.end_reason = 'compression'
          AND (child.session_key IS NULL OR child.session_key = ?)
      )
      SELECT s.id AS id, COALESCE(s.last_activity_at, s.ended_at, s.started_at) AS activity
      FROM chain JOIN sessions AS s ON s.id = chain.id
    `;

  const rawRows = (isBareSession
    ? db.prepare(query).all(seedId)
    : db.prepare(query).all(rawKey, rawKey)) as unknown as ReadonlyArray<Record<string, unknown>>;

  return rawRows.flatMap((row) => {
    const id = nonEmptyText(row["id"]);
    return id ? [{ id, lastActivityAt: seconds(row["activity"]) ?? 0 }] : [];
  });
}

/**
 * The newest `limit` messages of a conversation across its compression chain, oldest first.
 * Accepts either a raw key (`session:<id>` or gateway `session_key`) or a profile-namespaced key.
 */
export function readHermesChatTranscript(
  dbPath: string,
  encodedOrRawKey: string,
  limit: number,
  options: { readonly profile?: string; readonly nowSeconds: number },
): HermesChatTranscriptRows | null {
  const decoded = decodeProfileSessionKey(encodedOrRawKey);
  const profile = options.profile ?? decoded.profile;
  const rawKey = decoded.rawKey;
  const nowSeconds = options.nowSeconds;

  return withStateDb(dbPath, (db) => {
    const ids = collectSessionChainIds(db, rawKey);
    if (ids.length === 0) return { conversation: null, messages: [], truncated: false };

    const newestId = [...ids].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]!.id;
    const headerRow = db
      .prepare(
        `SELECT s.*, COALESCE(s.last_activity_at, s.ended_at, s.started_at) AS activity
         FROM sessions AS s WHERE s.id = ? LIMIT 1`,
      )
      .get(newestId) as Record<string, unknown> | undefined;

    const conversation = headerRow ? rowToConversation(db, profile, headerRow, nowSeconds) : null;

    const rows = db
      .prepare(
        `SELECT * FROM messages
         WHERE session_id IN (${ids.map(() => "?").join(", ")}) AND role IN ${VISIBLE_ROLES}
         ORDER BY timestamp DESC, id DESC LIMIT ?`,
      )
      .all(...ids.map((entry) => entry.id), limit + 1) as unknown as ReadonlyArray<
      Record<string, unknown>
    >;

    const page = rows.slice(0, limit);
    const messages = page.flatMap((row) => hermesChatMessageFrom(row) ?? []).toReversed();
    return { conversation, messages, truncated: rows.length > limit };
  });
}
