/**
 * Prompt builders, dual-format (tagged-block + JSON) parsers, and deterministic fallback
 * synthesizers for Elements Thread Intelligence (`askSearch` and `topicInsights`).
 *
 * Pure module with zero I/O so it can be unit-tested exhaustively and reused safely.
 */
import type {
  IsoDateTime,
  MessageId,
  ProjectId,
  ThreadId,
  ThreadIntelAskSearchMatch,
  ThreadIntelAskSearchResult,
  ThreadIntelConsolidation,
  ThreadIntelDecision,
  ThreadIntelDiamond,
  ThreadIntelDiamondState,
  ThreadIntelEffort,
  ThreadIntelHealthSignal,
  ThreadIntelLens,
  ThreadIntelPriority,
  ThreadIntelPriorityTier,
  ThreadIntelRecommendedAction,
  ThreadIntelThreadRelevance,
  ThreadIntelThreadStatus,
  ThreadIntelTopicInsightsResult,
  ThreadIntelTopicThread,
  ThreadIntelWorkState,
} from "@t3tools/contracts";
import { extractContentTokens } from "@t3tools/shared/fuzzyThreadSearch";

export interface ThreadCorpusRecord {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly branch: string | null;
  readonly status: ThreadIntelThreadStatus;
  readonly pinned: boolean;
  readonly updatedAt: IsoDateTime;
  readonly createdAt: IsoDateTime;
  readonly latestRunStatus: string | null;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly openPrCount: number;
  readonly mergedPrCount: number;
  readonly prSummary: string;
  readonly messageCount: number;
  readonly firstUserMessage: string;
  readonly latestUserMessage: string;
  readonly latestAssistantMessage: string;
  readonly hitSnippet: string | null;
  readonly hitMessageId: MessageId | null;
  readonly hitCount: number;
  readonly fuzzyScore: number;
  readonly forcedInclude?: boolean;
}

const VALID_HEALTH = new Set<ThreadIntelHealthSignal>([
  "on_track",
  "fragmented",
  "stalled",
  "ready_to_consolidate",
]);
const VALID_RELEVANCE = new Set<ThreadIntelThreadRelevance>(["core", "supporting", "tangential"]);
const VALID_WORK_STATE = new Set<ThreadIntelWorkState>([
  "shipping",
  "in_progress",
  "blocked",
  "stalled",
  "idea_only",
  "done_or_duplicate",
]);
const VALID_ACTION = new Set<ThreadIntelRecommendedAction>([
  "keep_active",
  "pin_now",
  "consolidate",
  "settle",
  "snooze",
  "revisit_diamond",
]);
const VALID_DIAMOND_STATE = new Set<ThreadIntelDiamondState>([
  "unbuilt_idea",
  "half_built",
  "stalled",
  "drifted",
  "ready_to_wire",
]);
const VALID_EFFORT = new Set<ThreadIntelEffort>(["low", "medium", "high"]);
const VALID_TIER = new Set<ThreadIntelPriorityTier>(["P0", "P1", "P2", "drop"]);

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function truncateExcerpt(text: string, maxChars: number): string {
  const clean = collapseWhitespace(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function formatThreadLineForPrompt(record: ThreadCorpusRecord, detailed: boolean): string {
  const flags: string[] = [record.status];
  if (record.pinned) flags.push("pinned");
  if (record.hasPendingApprovals || record.hasPendingUserInput) flags.push("waiting_on_user");
  if (record.latestRunStatus === "failed") flags.push("last_run_failed");
  if (record.openPrCount > 0) flags.push(`${record.openPrCount}_open_pr`);
  if (record.mergedPrCount > 0) flags.push(`${record.mergedPrCount}_merged_pr`);
  if (record.forcedInclude) flags.push("user_pinned_to_context");

  const header = `[id=${record.threadId}] title="${truncateExcerpt(record.title, 110)}" | project="${record.projectTitle}" | state=${flags.join(",")} | updated=${record.updatedAt.slice(0, 10)} | msgs=${record.messageCount}${record.branch ? ` | branch=${record.branch}` : ""}${record.prSummary ? ` | prs=${truncateExcerpt(record.prSummary, 100)}` : ""}`;

  const parts: string[] = [header];
  const firstLimit = detailed ? 260 : 170;
  const latestLimit = detailed ? 220 : 130;
  const assistantLimit = detailed ? 260 : 150;
  if (record.firstUserMessage) {
    parts.push(`  ask: ${truncateExcerpt(record.firstUserMessage, firstLimit)}`);
  }
  if (record.latestUserMessage && record.latestUserMessage !== record.firstUserMessage) {
    parts.push(`  latest_ask: ${truncateExcerpt(record.latestUserMessage, latestLimit)}`);
  }
  if (record.latestAssistantMessage) {
    parts.push(`  outcome: ${truncateExcerpt(record.latestAssistantMessage, assistantLimit)}`);
  }
  if (record.hitSnippet) {
    parts.push(`  hit: ${truncateExcerpt(record.hitSnippet, detailed ? 220 : 160)}`);
  }
  return parts.join("\n");
}

export function buildAskSearchPrompt(input: {
  readonly query: string;
  readonly candidates: ReadonlyArray<ThreadCorpusRecord>;
  readonly limit: number;
}): string {
  const catalog = input.candidates
    .map((record) => formatThreadLineForPrompt(record, false))
    .join("\n");

  return [
    "You are Elements' semantic thread finder. The user is searching for a past or active conversation and may not remember its exact title or keywords.",
    "Match by meaning, intent, synonyms, project context, and outcomes, not just literal substrings.",
    `Return up to ${input.limit} best matching threads ordered best-first. ONLY use exact thread IDs from <threads>. Never invent IDs. If nothing matches well, return zero MATCH lines.`,
    "",
    `<user_query>${input.query}</user_query>`,
    "",
    "<threads>",
    catalog || "(no threads)",
    "</threads>",
    "",
    'Put your formatted answer inside a JSON object with a single string field "transcription".',
    'Inside that "transcription" string, use ONLY these newline-delimited lines (no markdown fences):',
    "SUMMARY: <1-2 crisp sentences directly answering which thread(s) match and why>",
    "TOPIC: <optional 2-5 word topic name if 2+ threads share a theme worth exploring in PM mode, else none>",
    "MATCH: <exact threadId> | <confidence 0.10-1.00> | <concise 1-line reason why this thread matches the query>",
    "",
    'Return ONLY valid JSON: {"transcription": "..."}.',
  ].join("\n");
}

interface ParsedAskMatch {
  readonly threadId: string;
  readonly confidence: number;
  readonly why: string;
}

interface ParsedAskPayload {
  readonly summary: string;
  readonly topic: string | null;
  readonly matches: ReadonlyArray<ParsedAskMatch>;
}

function stripOuterBracketsIfWrapped(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return trimmed;
  let depth = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0 && i < trimmed.length - 1) return trimmed;
      if (depth < 0) return trimmed;
    }
  }
  return depth === 0 ? trimmed.slice(1, -1).trim() : trimmed;
}

const BOLD_DIRECTIVE_PREFIX_RE =
  /^(\*\*|__)(HEALTH|SUMMARY|TOPIC|MATCH|THREAD|DIAMOND|CONSOLIDATE|PRIORITY|DECISION)(?:\s*:\s*\1\s*|\1\s*:\s*)(?=\S)/i;
const WHOLE_LINE_BOLD_DIRECTIVE_RE =
  /^(\*\*|__)((?:HEALTH|SUMMARY|TOPIC|MATCH|THREAD|DIAMOND|CONSOLIDATE|PRIORITY|DECISION)\s*:\s*\S.*?)\1$/i;

const COMMONMARK_PUNCT_RE = /[\p{P}\p{S}]/u;

function isSingleOuterBoldSpan(inner: string, delim: string): boolean {
  const ch = delim[0];
  if (!ch) return false;
  let depth = 1;
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === "\\") {
      i += 2;
      continue;
    }
    if (inner[i] === "`") {
      let ticks = 1;
      while (i + ticks < inner.length && inner[i + ticks] === "`") ticks += 1;
      const close = inner.indexOf("`".repeat(ticks), i + ticks);
      if (close !== -1) {
        i = close + ticks;
        continue;
      }
      i += ticks;
      continue;
    }
    if (inner[i] !== ch) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < inner.length && inner[end] === ch) end += 1;
    const runLen = end - i;
    if (runLen >= 2) {
      const before = i > 0 ? inner[i - 1]! : " ";
      const after = end < inner.length ? inner[end]! : " ";
      const beforeSpace = /\s/.test(before);
      const afterSpace = /\s/.test(after);
      const beforePunct = COMMONMARK_PUNCT_RE.test(before);
      const afterPunct = COMMONMARK_PUNCT_RE.test(after);
      const leftFlanking = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
      const rightFlanking = !beforeSpace && (!beforePunct || afterSpace || afterPunct);
      if (leftFlanking === rightFlanking) return false;
      const pairs = Math.floor(runLen / 2);
      if (leftFlanking) {
        depth += pairs;
      } else {
        depth -= pairs;
        if (depth <= 0) return false;
      }
    }
    i = end;
  }
  return depth === 1;
}

function stripOuterDelimiterIfWrapped(raw: string, delimiter: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length <= delimiter.length * 2 ||
    !trimmed.startsWith(delimiter) ||
    !trimmed.endsWith(delimiter)
  ) {
    return trimmed;
  }
  const inner = trimmed.slice(delimiter.length, -delimiter.length);
  return inner.includes(delimiter) ? trimmed : inner.trim();
}

function normalizeDirectiveLine(rawLine: string): string {
  let line = rawLine.trim();
  if (!line || line.startsWith("```")) return "";
  for (let i = 0; i < 6; i += 1) {
    const next = line
      .replace(/^(?:>\s*)+/, "")
      .replace(/^#{1,6}\s+/, "")
      .replace(/^(?:[-*•]+|\d+[.)])\s+/, "")
      .trim();
    if (next === line) break;
    line = next;
  }
  if (!line || line.startsWith("```")) return "";
  const prefixNormalized = line.replace(BOLD_DIRECTIVE_PREFIX_RE, "$2: ");
  if (prefixNormalized !== line) {
    return prefixNormalized.trim();
  }
  const wholeLineMatch = WHOLE_LINE_BOLD_DIRECTIVE_RE.exec(line);
  if (
    wholeLineMatch?.[1] &&
    wholeLineMatch[2] &&
    isSingleOuterBoldSpan(wholeLineMatch[2], wholeLineMatch[1])
  ) {
    return wholeLineMatch[2].replace(/^([A-Z]+)\s*:\s*/i, "$1: ").trim();
  }
  return line;
}

function normalizeThreadIdToken(raw: string | undefined): string {
  if (!raw) return "";
  let cleaned = raw.trim();
  for (let i = 0; i < 6; i += 1) {
    let next = stripOuterBracketsIfWrapped(cleaned);
    next = stripOuterDelimiterIfWrapped(next, "**");
    next = stripOuterDelimiterIfWrapped(next, "__");
    next = stripOuterDelimiterIfWrapped(next, "`");
    next = stripOuterDelimiterIfWrapped(next, '"');
    next = stripOuterDelimiterIfWrapped(next, "'");
    next = next.replace(/^id\s*=\s*/i, "").trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

function tryParseAskJson(raw: string): ParsedAskPayload | null {
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "");
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      summary?: unknown;
      answerSummary?: unknown;
      topic?: unknown;
      suggestedTopic?: unknown;
      matches?: unknown;
    };
    if (!Array.isArray(parsed.matches)) return null;
    const matches: ParsedAskMatch[] = [];
    for (const item of parsed.matches) {
      if (typeof item !== "object" || item === null) continue;
      const entry = item as Record<string, unknown>;
      const threadId = normalizeThreadIdToken(
        typeof entry.threadId === "string"
          ? entry.threadId
          : typeof entry.id === "string"
            ? entry.id
            : "",
      );
      if (!threadId) continue;
      const confidence = clamp(Number(entry.confidence ?? 0.75), 0.05, 1);
      const why =
        typeof entry.why === "string"
          ? collapseWhitespace(entry.why)
          : typeof entry.reason === "string"
            ? collapseWhitespace(entry.reason)
            : "";
      matches.push({ threadId, confidence, why });
    }
    const summary =
      typeof parsed.summary === "string"
        ? collapseWhitespace(parsed.summary)
        : typeof parsed.answerSummary === "string"
          ? collapseWhitespace(parsed.answerSummary)
          : "";
    const rawTopic =
      typeof parsed.topic === "string"
        ? parsed.topic
        : typeof parsed.suggestedTopic === "string"
          ? parsed.suggestedTopic
          : "";
    const topic =
      rawTopic.trim() && rawTopic.trim().toLowerCase() !== "none"
        ? collapseWhitespace(rawTopic)
        : null;
    return { summary, topic, matches };
  } catch {
    return null;
  }
}

export function parseAskSearchOutput(
  rawText: string,
  candidates: ReadonlyArray<ThreadCorpusRecord>,
  input: {
    readonly query: string;
    readonly limit: number;
    readonly modelLabel: string | null;
    readonly totalThreadsScanned: number;
    readonly durationMs: number;
  },
): ThreadIntelAskSearchResult | null {
  const byId = new Map<string, ThreadCorpusRecord>(candidates.map((c) => [c.threadId, c]));
  const jsonParsed = tryParseAskJson(rawText);

  let summary = "";
  let suggestedTopic: string | null = null;
  const parsedMatches: ParsedAskMatch[] = [];

  if (jsonParsed) {
    summary = jsonParsed.summary;
    suggestedTopic = jsonParsed.topic;
    parsedMatches.push(...jsonParsed.matches);
  } else {
    for (const rawLine of rawText.split(/\r?\n/)) {
      const line = normalizeDirectiveLine(rawLine);
      if (!line) continue;
      if (/^SUMMARY:/i.test(line)) {
        const nextSummary = collapseWhitespace(line.replace(/^SUMMARY:\s*/i, ""));
        if (nextSummary) {
          summary = nextSummary;
        }
      } else if (/^TOPIC:/i.test(line)) {
        const topicValue = collapseWhitespace(line.replace(/^TOPIC:\s*/i, ""));
        if (topicValue && topicValue.toLowerCase() !== "none" && topicValue !== "-") {
          suggestedTopic = topicValue;
        }
      } else if (/^MATCH:/i.test(line)) {
        const body = line.replace(/^MATCH:\s*/i, "");
        const parts = body.split("|").map((p) => p.trim());
        const threadId = normalizeThreadIdToken(parts[0]);
        if (!threadId) continue;
        const confidence = clamp(Number.parseFloat(parts[1] ?? "0.75") || 0.75, 0.05, 1);
        const why = collapseWhitespace(parts.slice(2).join(" | "));
        parsedMatches.push({ threadId, confidence, why });
      }
    }
  }

  if (!summary && parsedMatches.length === 0) {
    return null;
  }

  const seen = new Set<string>();
  const matches: ThreadIntelAskSearchMatch[] = [];
  for (const item of parsedMatches) {
    if (seen.has(item.threadId)) continue;
    const record = byId.get(item.threadId);
    if (!record) continue;
    seen.add(item.threadId);
    const snippet =
      record.hitSnippet ??
      (record.firstUserMessage ? truncateExcerpt(record.firstUserMessage, 180) : null) ??
      (record.latestAssistantMessage ? truncateExcerpt(record.latestAssistantMessage, 180) : null);
    matches.push({
      threadId: record.threadId,
      projectId: record.projectId,
      title: record.title,
      projectTitle: record.projectTitle,
      status: record.status,
      pinned: record.pinned,
      updatedAt: record.updatedAt,
      confidence: Math.round(item.confidence * 100) / 100,
      why: item.why || `Related to "${input.query}".`,
      snippet,
      messageId: record.hitMessageId,
      linkedPrCount: record.openPrCount + record.mergedPrCount,
    });
    if (matches.length >= input.limit) break;
  }

  if (!suggestedTopic && matches.length >= 2) {
    const tokens = extractContentTokens(input.query).slice(0, 4);
    suggestedTopic = tokens.length > 0 ? tokens.join(" ") : input.query.slice(0, 48);
  }

  return {
    query: input.query,
    mode: "llm",
    modelLabel: input.modelLabel,
    answerSummary:
      summary ||
      (matches.length > 0
        ? `Found ${matches.length} relevant thread${matches.length === 1 ? "" : "s"} for "${input.query}".`
        : `No threads closely matched "${input.query}".`),
    matches,
    suggestedTopic,
    totalThreadsScanned: input.totalThreadsScanned,
    fallbackReason: null,
    durationMs: Math.max(0, Math.round(input.durationMs)),
  };
}

export function buildFallbackAskSearchResult(input: {
  readonly query: string;
  readonly candidates: ReadonlyArray<ThreadCorpusRecord>;
  readonly limit: number;
  readonly totalThreadsScanned: number;
  readonly fallbackReason: string;
  readonly durationMs: number;
}): ThreadIntelAskSearchResult {
  const ranked = input.candidates
    .filter((c) => c.fuzzyScore > 0 || c.hitCount > 0)
    .slice(0, input.limit);

  const matches: ThreadIntelAskSearchMatch[] = ranked.map((record) => {
    const confidence = clamp(
      record.fuzzyScore > 0 ? Math.min(0.95, 0.35 + record.fuzzyScore * 0.55) : 0.45,
      0.2,
      0.95,
    );
    const why =
      record.hitCount > 0
        ? `Matched ${record.hitCount} message${record.hitCount === 1 ? "" : "s"} in this thread.`
        : `Fuzzy match on title/branch in ${record.projectTitle}.`;
    return {
      threadId: record.threadId,
      projectId: record.projectId,
      title: record.title,
      projectTitle: record.projectTitle,
      status: record.status,
      pinned: record.pinned,
      updatedAt: record.updatedAt,
      confidence: Math.round(confidence * 100) / 100,
      why,
      snippet:
        record.hitSnippet ??
        (record.firstUserMessage ? truncateExcerpt(record.firstUserMessage, 180) : null),
      messageId: record.hitMessageId,
      linkedPrCount: record.openPrCount + record.mergedPrCount,
    };
  });

  const tokens = extractContentTokens(input.query).slice(0, 4);
  return {
    query: input.query,
    mode: "fuzzy_fallback",
    modelLabel: null,
    answerSummary:
      matches.length > 0
        ? `Found ${matches.length} fuzzy & message match${matches.length === 1 ? "" : "es"} locally (AI rerank unavailable).`
        : `No local fuzzy matches for "${input.query}". Try broadening your terms or opening Topic PM.`,
    matches,
    suggestedTopic:
      matches.length >= 2
        ? tokens.length > 0
          ? tokens.join(" ")
          : input.query.slice(0, 48)
        : null,
    totalThreadsScanned: input.totalThreadsScanned,
    fallbackReason: input.fallbackReason,
    durationMs: Math.max(0, Math.round(input.durationMs)),
  };
}

const LENS_INSTRUCTIONS: Readonly<Record<ThreadIntelLens, string>> = {
  pm_overview:
    "Act as a sharp Product Manager & Product Owner: synthesize where this topic stands across all threads, surface buried high-leverage Diamonds in the Rough, identify overlapping threads to consolidate/settle, and output a crisp P0/P1/P2/drop reprioritized plan.",
  diamonds:
    "Prioritize the Diamonds-in-the-Rough hunt: find forgotten, half-built, drifted, or ready-to-wire high-leverage ideas hidden inside these threads. Score each diamond 1-10 for leverage, cite grounded evidence, and give a crisp 1-click prompt to execute it.",
  consolidate:
    "Prioritize consolidation & inbox cleanup: group overlapping or fragmented threads into clean clusters, identify which single canonical thread to keep, which duplicate/done threads can be settled immediately, and stitch their decisions into unified prompts.",
  reprioritize:
    "Prioritize ruthless Product Owner stack-ranking: classify work into P0 (do right now / unblock), P1 (next wave), P2 (snooze for later), and drop/settle. Highlight contradictions or decisions blocking momentum.",
};

export function buildTopicInsightsPrompt(input: {
  readonly topic: string;
  readonly lens: ThreadIntelLens;
  readonly candidates: ReadonlyArray<ThreadCorpusRecord>;
}): string {
  const catalog = input.candidates
    .map((record, index) => formatThreadLineForPrompt(record, index < 22))
    .join("\n");

  return [
    LENS_INSTRUCTIONS[input.lens],
    "Select EVERY thread genuinely related to the topic (and always include any thread marked user_pinned_to_context). ONLY use exact threadIds from <threads>. Never fabricate IDs, quotes, or PRs.",
    "",
    `<topic>${input.topic}</topic>`,
    `<focus_lens>${input.lens}</focus_lens>`,
    "",
    "<threads>",
    catalog || "(no threads)",
    "</threads>",
    "",
    'Put your formatted PM synthesis inside a JSON object with a single string field "transcription".',
    "Inside that \"transcription\" string, use ONLY these newline-delimited directives (avoid '|' inside text fields; no markdown fences):",
    "HEALTH: <on_track|fragmented|stalled|ready_to_consolidate>",
    "SUMMARY: <2-3 punchy sentences summarizing the current state, biggest bottleneck, and highest-leverage move>",
    "THREAD: <threadId> | <core|supporting|tangential> | <shipping|in_progress|blocked|stalled|idea_only|done_or_duplicate> | <keep_active|pin_now|consolidate|settle|snooze|revisit_diamond> | <1-line takeaway> | <short reason>",
    "DIAMOND: <title> | <leverage 1-10> | <low|medium|high> | <unbuilt_idea|half_built|stalled|drifted|ready_to_wire> | <comma-separated threadIds> | <concise summary> | <grounded quote/evidence from thread> | <1-click prompt to build/wire it>",
    "CONSOLIDATE: <cluster title> | <keepThreadId or none> | <comma-separated settleThreadIds or none> | <comma-separated allThreadIds> | <why consolidate> | <1-click consolidated brief prompt>",
    "PRIORITY: <P0|P1|P2|drop> | <title> | <comma-separated threadIds> | <why now> | <concrete next step> | <1-click execution prompt>",
    "DECISION: <decision question> | <option 1 ; option 2> | <comma-separated threadIds>",
    "",
    "Produce 3-6 PRIORITY lines, 2-5 DIAMOND lines, 1-3 CONSOLIDATE lines (when overlaps exist), 0-3 DECISION lines, and a THREAD line for every related thread.",
    'Return ONLY valid JSON: {"transcription": "..."}.',
  ].join("\n");
}

function splitThreadIdListTokens(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let bracketDepth = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "[") {
      bracketDepth += 1;
      current += ch;
      continue;
    }
    if (ch === "]") {
      if (bracketDepth > 0) bracketDepth -= 1;
      current += ch;
      continue;
    }
    if (bracketDepth === 0 && (ch === "," || ch === ";" || /\s/.test(ch))) {
      if (current.trim()) tokens.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function parseThreadIdList(raw: string | undefined, validIds: ReadonlySet<string>): ThreadId[] {
  if (!raw) return [];
  let trimmed = raw.trim();
  for (let i = 0; i < 4; i += 1) {
    let next = stripOuterDelimiterIfWrapped(trimmed, "`");
    next = stripOuterDelimiterIfWrapped(next, "**");
    next = stripOuterDelimiterIfWrapped(next, "__");
    next = stripOuterDelimiterIfWrapped(next, '"');
    next = stripOuterDelimiterIfWrapped(next, "'");
    next = stripOuterBracketsIfWrapped(next);
    if (next === trimmed) break;
    trimmed = next;
  }
  if (!trimmed || trimmed.toLowerCase() === "none" || trimmed === "-") return [];
  const out: ThreadId[] = [];
  const seen = new Set<string>();
  const recordIfValid = (token: string): boolean => {
    const cleaned = normalizeThreadIdToken(token);
    if (cleaned && validIds.has(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned as ThreadId);
      return true;
    }
    return false;
  };
  for (const part of splitThreadIdListTokens(trimmed)) {
    if (recordIfValid(part)) continue;
    const unwrapped = stripOuterBracketsIfWrapped(part);
    if (unwrapped !== part && /[,;\s]/.test(unwrapped)) {
      for (const nested of splitThreadIdListTokens(unwrapped)) {
        recordIfValid(nested);
      }
      continue;
    }
    if (/[,;\s]/.test(part)) {
      for (const fallbackPart of part.split(/[,;\s]+/)) {
        recordIfValid(fallbackPart);
      }
    }
  }
  return out;
}

function pickEnum<T extends string>(
  raw: string | undefined,
  valid: ReadonlySet<T>,
  fallback: T,
): T {
  const normalized = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (valid.has(normalized as T)) return normalized as T;
  // Support uppercase tiers like P0/P1/P2
  const upper = (raw ?? "").trim().toUpperCase();
  if (valid.has(upper as T)) return upper as T;
  return fallback;
}

function buildMasterBriefPrompt(input: {
  readonly topic: string;
  readonly executiveSummary: string;
  readonly threads: ReadonlyArray<ThreadIntelTopicThread>;
  readonly priorities: ReadonlyArray<ThreadIntelPriority>;
  readonly diamonds: ReadonlyArray<ThreadIntelDiamond>;
}): string {
  const lines: string[] = [
    `# Topic Consolidation Brief: ${input.topic}`,
    "",
    input.executiveSummary,
    "",
    `## Threads in Scope (${input.threads.length})`,
  ];
  for (const t of input.threads.slice(0, 15)) {
    lines.push(
      `- **${t.title}** (\`${t.threadId}\`, ${t.workState}, action: ${t.recommendedAction}): ${t.oneLineTakeaway}`,
    );
  }
  if (input.priorities.length > 0) {
    lines.push("", "## Reprioritized Plan");
    for (const p of input.priorities.slice(0, 6)) {
      lines.push(`${p.rank}. **[${p.tier}] ${p.title}**: ${p.nextStep} _(${p.whyNow})_`);
    }
  }
  if (input.diamonds.length > 0) {
    lines.push("", "## Diamonds in the Rough");
    for (const d of input.diamonds.slice(0, 5)) {
      lines.push(
        `- **${d.id}: ${d.title}** (leverage ${d.leverageScore}/10, ${d.effort} effort, ${d.state}): ${d.summary}`,
      );
    }
  }
  lines.push(
    "",
    "Please read the referenced threads as needed, reconcile any open decisions, and execute the top P0 priority end-to-end.",
  );
  return lines.join("\n");
}

function inferHeuristicWorkState(record: ThreadCorpusRecord): ThreadIntelWorkState {
  if (
    record.hasPendingApprovals ||
    record.hasPendingUserInput ||
    record.latestRunStatus === "failed"
  ) {
    return "blocked";
  }
  if (record.status === "settled" || record.status === "archived") {
    return record.mergedPrCount > 0 ? "shipping" : "done_or_duplicate";
  }
  if (record.status === "working" || record.openPrCount > 0) {
    return "in_progress";
  }
  if (record.messageCount <= 2) {
    return "idea_only";
  }
  return "stalled";
}

function inferHeuristicAction(
  record: ThreadCorpusRecord,
  workState: ThreadIntelWorkState,
): { readonly action: ThreadIntelRecommendedAction; readonly reason: string } {
  if (workState === "blocked") {
    return { action: "pin_now", reason: "Needs your input or failed on its latest run." };
  }
  if (record.openPrCount > 0) {
    return { action: "pin_now", reason: `Has ${record.openPrCount} open PR(s) ready to land.` };
  }
  if (workState === "done_or_duplicate") {
    return { action: "settle", reason: "Already settled or completed; keep out of active flow." };
  }
  if (workState === "idea_only") {
    return {
      action: "revisit_diamond",
      reason: "Early-stage idea with low message count; check if high leverage.",
    };
  }
  if (workState === "stalled") {
    return { action: "consolidate", reason: "Active thread without recent shipping movement." };
  }
  return { action: "keep_active", reason: "Currently progressing." };
}

function defaultTopicThread(record: ThreadCorpusRecord, index: number): ThreadIntelTopicThread {
  const workState = inferHeuristicWorkState(record);
  const { action, reason } = inferHeuristicAction(record, workState);
  const takeaway =
    truncateExcerpt(
      record.latestAssistantMessage || record.firstUserMessage || record.prSummary || record.title,
      150,
    ) || record.title;
  return {
    threadId: record.threadId,
    projectId: record.projectId,
    title: record.title,
    projectTitle: record.projectTitle,
    status: record.status,
    pinned: record.pinned,
    updatedAt: record.updatedAt,
    branch: record.branch,
    openPrCount: record.openPrCount,
    mergedPrCount: record.mergedPrCount,
    relevance:
      record.forcedInclude || index < 5 ? "core" : index < 12 ? "supporting" : "tangential",
    workState,
    oneLineTakeaway: takeaway,
    recommendedAction: action,
    recommendedReason: reason,
  };
}

export function parseTopicInsightsOutput(
  rawText: string,
  candidates: ReadonlyArray<ThreadCorpusRecord>,
  input: {
    readonly topic: string;
    readonly lens: ThreadIntelLens;
    readonly modelLabel: string | null;
    readonly generatedAt: IsoDateTime;
    readonly durationMs: number;
    readonly totalThreadsScanned: number;
  },
): ThreadIntelTopicInsightsResult | null {
  const byId = new Map<string, ThreadCorpusRecord>(candidates.map((c) => [c.threadId, c]));
  const validIds = new Set<string>(byId.keys());

  let healthSignal: ThreadIntelHealthSignal = "fragmented";
  let executiveSummary = "";
  const threads: ThreadIntelTopicThread[] = [];
  const seenThreadIds = new Set<string>();
  const diamonds: ThreadIntelDiamond[] = [];
  const consolidations: ThreadIntelConsolidation[] = [];
  const priorities: ThreadIntelPriority[] = [];
  const decisionsNeeded: ThreadIntelDecision[] = [];

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = normalizeDirectiveLine(rawLine);
    if (!line) continue;

    if (/^HEALTH:/i.test(line)) {
      const rawHealth = line.replace(/^HEALTH:\s*/i, "").trim();
      if (rawHealth) {
        healthSignal = pickEnum(rawHealth, VALID_HEALTH, "fragmented");
      }
      continue;
    }
    if (/^SUMMARY:/i.test(line)) {
      const nextSummary = collapseWhitespace(line.replace(/^SUMMARY:\s*/i, ""));
      if (nextSummary) {
        executiveSummary = nextSummary;
      }
      continue;
    }
    if (/^THREAD:/i.test(line)) {
      const parts = line
        .replace(/^THREAD:\s*/i, "")
        .split("|")
        .map((p) => p.trim());
      const threadId = normalizeThreadIdToken(parts[0]);
      const record = byId.get(threadId);
      if (!record || seenThreadIds.has(threadId)) continue;
      seenThreadIds.add(threadId);
      const relevance = pickEnum(parts[1], VALID_RELEVANCE, "supporting");
      const workState = pickEnum(parts[2], VALID_WORK_STATE, inferHeuristicWorkState(record));
      const recommendedAction = pickEnum(parts[3], VALID_ACTION, "keep_active");
      const oneLineTakeaway =
        collapseWhitespace(parts[4] ?? "") ||
        truncateExcerpt(
          record.latestAssistantMessage || record.firstUserMessage || record.title,
          150,
        );
      const recommendedReason =
        collapseWhitespace(parts.slice(5).join(" | ")) || "Related to topic.";
      threads.push({
        threadId: record.threadId,
        projectId: record.projectId,
        title: record.title,
        projectTitle: record.projectTitle,
        status: record.status,
        pinned: record.pinned,
        updatedAt: record.updatedAt,
        branch: record.branch,
        openPrCount: record.openPrCount,
        mergedPrCount: record.mergedPrCount,
        relevance,
        workState,
        oneLineTakeaway,
        recommendedAction,
        recommendedReason,
      });
      continue;
    }
    if (/^DIAMOND:/i.test(line)) {
      const parts = line
        .replace(/^DIAMOND:\s*/i, "")
        .split("|")
        .map((p) => p.trim());
      const title = collapseWhitespace(parts[0] ?? "");
      if (!title) continue;
      const leverageScore =
        Math.round(clamp(Number.parseFloat(parts[1] ?? "7.5") || 7.5, 1, 10) * 10) / 10;
      const effort = pickEnum(parts[2], VALID_EFFORT, "medium");
      const state = pickEnum(parts[3], VALID_DIAMOND_STATE, "unbuilt_idea");
      const sourceThreadIds = parseThreadIdList(parts[4], validIds);
      const summary = collapseWhitespace(parts[5] ?? "") || title;
      const evidenceQuote = collapseWhitespace(parts[6] ?? "");
      const suggestedPrompt =
        collapseWhitespace(parts.slice(7).join(" | ")) ||
        `Build and wire "${title}" (from ${sourceThreadIds.join(", ") || input.topic}): ${summary}`;
      diamonds.push({
        id: `D${diamonds.length + 1}`,
        title,
        summary,
        leverageScore,
        effort,
        state,
        evidenceQuote,
        sourceThreadIds,
        suggestedPrompt,
      });
      continue;
    }
    if (/^CONSOLIDATE:/i.test(line)) {
      const parts = line
        .replace(/^CONSOLIDATE:\s*/i, "")
        .split("|")
        .map((p) => p.trim());
      const title = collapseWhitespace(parts[0] ?? "");
      if (!title) continue;
      const keepRaw = normalizeThreadIdToken(parts[1]);
      const keepThreadId = validIds.has(keepRaw) ? (keepRaw as ThreadId) : null;
      const settleThreadIds = parseThreadIdList(parts[2], validIds).filter(
        (id) => id !== keepThreadId,
      );
      const threadIds = parseThreadIdList(parts[3], validIds);
      const mergedThreadIds = [
        ...new Set([...(keepThreadId ? [keepThreadId] : []), ...settleThreadIds, ...threadIds]),
      ];
      if (mergedThreadIds.length === 0) continue;
      const rationale = collapseWhitespace(parts[4] ?? "") || "Overlapping work on this topic.";
      const consolidatedPrompt =
        collapseWhitespace(parts.slice(5).join(" | ")) ||
        `Consolidate ${mergedThreadIds.length} threads on "${title}" (${mergedThreadIds.join(", ")}). Reconcile decisions and deliver one unified next step.`;
      consolidations.push({
        id: `C${consolidations.length + 1}`,
        title,
        rationale,
        threadIds: mergedThreadIds,
        keepThreadId,
        settleThreadIds,
        consolidatedPrompt,
      });
      continue;
    }
    if (/^PRIORITY:/i.test(line)) {
      const parts = line
        .replace(/^PRIORITY:\s*/i, "")
        .split("|")
        .map((p) => p.trim());
      const tier = pickEnum(parts[0], VALID_TIER, "P1");
      const title = collapseWhitespace(parts[1] ?? "");
      if (!title) continue;
      const threadIds = parseThreadIdList(parts[2], validIds);
      const whyNow = collapseWhitespace(parts[3] ?? "") || "High impact for this topic.";
      const nextStep = collapseWhitespace(parts[4] ?? "") || title;
      const suggestedPrompt =
        collapseWhitespace(parts.slice(5).join(" | ")) ||
        `Execute ${tier} priority "${title}": ${nextStep}${threadIds.length > 0 ? ` (context threads: ${threadIds.join(", ")})` : ""}`;
      priorities.push({
        rank: priorities.length + 1,
        tier,
        title,
        whyNow,
        nextStep,
        threadIds,
        suggestedPrompt,
      });
      continue;
    }
    if (/^DECISION:/i.test(line)) {
      const parts = line
        .replace(/^DECISION:\s*/i, "")
        .split("|")
        .map((p) => p.trim());
      const question = collapseWhitespace(parts[0] ?? "");
      if (!question) continue;
      const options = (parts[1] ?? "")
        .split(";")
        .map((opt) => collapseWhitespace(opt))
        .filter((opt) => opt.length > 0);
      const threadIds = parseThreadIdList(parts[2], validIds);
      decisionsNeeded.push({ question, options, threadIds });
    }
  }

  if (
    !executiveSummary &&
    threads.length === 0 &&
    priorities.length === 0 &&
    diamonds.length === 0
  ) {
    return null;
  }

  // Always retain explicitly user-pinned threads in the Context Pool even if the model skipped them.
  for (const [index, record] of candidates.entries()) {
    if (record.forcedInclude && !seenThreadIds.has(record.threadId)) {
      seenThreadIds.add(record.threadId);
      threads.push(defaultTopicThread(record, index));
    }
  }

  // If the LLM returned priorities/diamonds but omitted THREAD rows, hydrate referenced + top candidates.
  if (threads.length === 0) {
    for (const [index, record] of candidates.slice(0, 12).entries()) {
      threads.push(defaultTopicThread(record, index));
    }
  }

  const finalSummary =
    executiveSummary ||
    `Synthesized ${threads.length} threads related to "${input.topic}" with ${priorities.length} prioritized actions and ${diamonds.length} diamonds in the rough.`;

  return {
    topic: input.topic,
    lens: input.lens,
    mode: "llm",
    modelLabel: input.modelLabel,
    generatedAt: input.generatedAt,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    totalThreadsScanned: input.totalThreadsScanned,
    executiveSummary: finalSummary,
    healthSignal,
    threads,
    diamonds: diamonds.sort((a, b) => b.leverageScore - a.leverageScore),
    consolidations,
    priorities,
    decisionsNeeded,
    masterBriefPrompt: buildMasterBriefPrompt({
      topic: input.topic,
      executiveSummary: finalSummary,
      threads,
      priorities,
      diamonds,
    }),
    fallbackReason: null,
  };
}

export function buildFallbackTopicInsightsResult(input: {
  readonly topic: string;
  readonly lens: ThreadIntelLens;
  readonly candidates: ReadonlyArray<ThreadCorpusRecord>;
  readonly generatedAt: IsoDateTime;
  readonly durationMs: number;
  readonly totalThreadsScanned: number;
  readonly fallbackReason: string;
}): ThreadIntelTopicInsightsResult {
  const relevant = input.candidates.slice(0, 18);
  const threads: ThreadIntelTopicThread[] = relevant.map((record, index) =>
    defaultTopicThread(record, index),
  );

  const openPrThreads = threads.filter((t) => t.openPrCount > 0);
  const blockedThreads = threads.filter((t) => t.workState === "blocked");
  const activeThreads = threads.filter((t) => t.status === "active" || t.status === "working");
  const ideaThreads = threads.filter(
    (t) => t.workState === "idea_only" || t.workState === "stalled",
  );

  const healthSignal: ThreadIntelHealthSignal =
    blockedThreads.length > 0
      ? "stalled"
      : activeThreads.length >= 4
        ? "fragmented"
        : threads.length >= 3
          ? "ready_to_consolidate"
          : "on_track";

  const priorities: ThreadIntelPriority[] = [];
  for (const t of [...blockedThreads, ...openPrThreads].slice(0, 3)) {
    if (priorities.some((p) => p.threadIds.includes(t.threadId))) continue;
    priorities.push({
      rank: priorities.length + 1,
      tier: "P0",
      title: t.title,
      whyNow: t.recommendedReason,
      nextStep:
        t.openPrCount > 0
          ? `Review and land ${t.openPrCount} open PR(s) tied to this thread.`
          : `Unblock and finish "${t.title}".`,
      threadIds: [t.threadId],
      suggestedPrompt: `Continue and unblock "${t.title}" (${t.threadId}): ${t.oneLineTakeaway}`,
    });
  }
  for (const t of activeThreads.slice(0, 3)) {
    if (priorities.some((p) => p.threadIds.includes(t.threadId))) continue;
    priorities.push({
      rank: priorities.length + 1,
      tier: priorities.length === 0 ? "P0" : "P1",
      title: t.title,
      whyNow: "Active workstream related to this topic.",
      nextStep: `Synthesize current progress and define the final ship milestone for "${t.title}".`,
      threadIds: [t.threadId],
      suggestedPrompt: `Consolidate progress and finish "${t.title}" (${t.threadId}).`,
    });
  }

  const diamonds: ThreadIntelDiamond[] = ideaThreads.slice(0, 4).map((t, index) => ({
    id: `D${index + 1}`,
    title: t.title,
    summary: t.oneLineTakeaway,
    leverageScore: Math.max(5.5, 8.2 - index * 0.6),
    effort: t.openPrCount > 0 ? "low" : "medium",
    state: t.workState === "idea_only" ? "unbuilt_idea" : "stalled",
    evidenceQuote: t.oneLineTakeaway,
    sourceThreadIds: [t.threadId],
    suggestedPrompt: `Revisit and implement the core idea from "${t.title}" (${t.threadId}): ${t.oneLineTakeaway}`,
  }));

  const consolidations: ThreadIntelConsolidation[] = [];
  if (activeThreads.length >= 2) {
    const keep = activeThreads[0]!;
    const rest = activeThreads.slice(1, 5);
    consolidations.push({
      id: "C1",
      title: `Consolidate ${rest.length + 1} active "${input.topic}" threads`,
      rationale:
        "Multiple active threads cover this topic simultaneously. Keeping one canonical thread and settling duplicates reduces context fragmentation.",
      threadIds: [keep.threadId, ...rest.map((r) => r.threadId)],
      keepThreadId: keep.threadId,
      settleThreadIds: rest.map((r) => r.threadId),
      consolidatedPrompt: `Consolidate the work across "${keep.title}" and ${rest.map((r) => `"${r.title}"`).join(", ")} into one canonical plan and execute the highest-leverage next step.`,
    });
  }

  const executiveSummary =
    threads.length === 0
      ? `No threads matched "${input.topic}". Try a broader topic or include settled/archived threads.`
      : `Pulled ${threads.length} thread${threads.length === 1 ? "" : "s"} related to "${input.topic}" (${activeThreads.length} active, ${openPrThreads.length} with open PRs, ${blockedThreads.length} needing attention). Heuristic PM view shown while LLM synthesis is unavailable.`;

  return {
    topic: input.topic,
    lens: input.lens,
    mode: "fuzzy_fallback",
    modelLabel: null,
    generatedAt: input.generatedAt,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    totalThreadsScanned: input.totalThreadsScanned,
    executiveSummary,
    healthSignal,
    threads,
    diamonds,
    consolidations,
    priorities,
    decisionsNeeded: [],
    masterBriefPrompt: buildMasterBriefPrompt({
      topic: input.topic,
      executiveSummary,
      threads,
      priorities,
      diamonds,
    }),
    fallbackReason: input.fallbackReason,
  };
}
