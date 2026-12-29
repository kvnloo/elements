// oxlint-disable effecttsgo/node-builtin-import -- reads Hermes Kanban SQLite tables and hashes ask contracts synchronously.
/**
 * Ask-contract builders, trackability + B3 shallow-exit detectors, and read-only Hermes Kanban /
 * receipt readers. Cards use `ask:t3:<threadId>` and `--assignee t3` (outside Hermes dispatch).
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { resolveHermesHome } from "./hermesCronState.ts";

export const HERMES_KANBAN_T3_ASSIGNEE = "t3";
export const ASK_KEY_PREFIX = "ask:";
export const ASK_CONTRACT_FENCE = "ask-contract";
const ASK_CONTRACT_VERSION = 1;
export const ASK_REPEAT_AFTER_MS = 120_000;
export const MAX_REVIEW_BOUNCES_PER_CARD = 2;
const DUP_WINDOW_S = 7 * 86_400;

type HermesAskMessageKind = "ask" | "followup" | "question" | "chat" | "relay" | "drop" | "context";

export interface HermesAskClause {
  readonly n: number;
  readonly start: number;
  readonly end: number;
  readonly quote: string;
  readonly done_check: string | null;
  readonly status: "open";
}

interface HermesAskContract {
  readonly version: typeof ASK_CONTRACT_VERSION;
  readonly quote_sha: string;
  readonly accepted: null;
  readonly items: ReadonlyArray<HermesAskClause>;
}

export interface HermesKanbanCardRow {
  readonly id: string;
  readonly board: string;
  readonly status: string;
  readonly assignee: string | null;
  readonly idempotencyKey: string | null;
  readonly workspacePath: string | null;
  readonly branchName: string | null;
  readonly title: string;
  readonly body: string;
  readonly createdAt: number | null;
  readonly completedAt: number | null;
}

interface HermesKanbanCommentRow {
  readonly id: number;
  readonly author: string;
  readonly body: string;
  readonly createdAt: number | null;
}

export interface HermesReviewIdentityFields {
  readonly submissionId: string | null;
  readonly runId: string | null;
  readonly reviewRunId: string | null;
}

export interface HermesAskReviewReceipt extends HermesReviewIdentityFields {
  readonly card: string;
  readonly board: string;
  readonly verdict: "pass" | "fail";
  readonly reviewer: string;
  readonly owner: string | null;
  readonly at: number;
  readonly body_sha: string;
  readonly problems: ReadonlyArray<string>;
}

export interface HermesChangesRequestedEvent extends HermesReviewIdentityFields {
  readonly eventId: number;
  readonly card: string;
  readonly board: string;
  readonly reviewer: string;
  readonly implementer: string | null;
  readonly reason: string;
  readonly createdAt: number;
}

export interface HermesReviewRequestedEvent {
  readonly eventId: number;
  readonly createdAt: number;
  readonly submissionId: string | null;
  readonly runId: string | null;
  readonly originRunId: string | null;
}

type ShallowExitDecision =
  | { readonly triggered: false; readonly reason: string }
  | {
      readonly triggered: true;
      readonly reason: string;
      readonly editCount: number;
      readonly toolCount: number;
      readonly permissionDeflection: boolean;
    };

const T3_CITATION_RE = /\[Assistant quote\]\(t3-citation:\/\/[^)]*\)\s*/gi;

const RELAY_RE =
  /^\s*(?:[\u2714\u2705\u23f8\u2716\u274c\u26a0\u{1F534}\u{1F7E2}]\ufe0f?\s*\[|\[(?:SYSTEM|system|cron|kanban|Hermes Kanban|T3 Code:|ASYNC DELEGATION|IMPORTANT:|Background process|Note:|Delegat|z0live-lane)|<(?:system|SYSTEM_MESSAGE|task-notification|t3_code_instructions)|Kanban t_[0-9a-f]{8} (?:done|blocked)|Message from \u{1F916}|(?:You are the )?[\w-]+ meta-orchestrator,? tick\b)/u;

const CHAT_RE =
  /^(?:ok(?:ay)?|k|kk|ya|yah|yea|yeah|yes|yep|yup|no|nope|nah|thanks|thank you|thx|ty|lol|lmao|nice|cool|great|perfect|sure|hm+|hmm+|wow|gm|gn|done|go|good|bet|word|fine|ack|right|ready|ok ready)[\s!.?]*$/i;

const FOLLOW_LEAD_RE =
  /^(?:(?:ok(?:ay)?\s+)?(?:lmk|let me know|keep me posted|ping me)\b|no[,.!\s]|nope|actually|instead|also\b|and\b|plus\b|oh and|btw|wait|but\b|ok(?:ay)?\s*&|\d+\s*(?:go|yes|ok)\b|(?:option|go with)\s*\d|yes[,.!\s]|ya[,.!\s]|yeah[,.!\s])/i;

const ASK_PHRASE_RE =
  /(?<!\b(?:how|why|what|when|where|who|which|if|whether)\s+)\b(?:can|could|would|will)\s+(?:you|u|we|ya)\b(?!\s+(?:explain|tell me why|clarify|confirm whether|remind me))|\bplease\b|\bpls\b|\bplz\b|\bi (?:want|need|would like|wanna)\b|\bwe (?:need|should|must|have to)\b|\byou (?:should|need to|must|have to)\b|\bu (?:should|need to)\b|\blet'?s\b|\bmake sure\b|\bgo ahead\b|(?<!\b(?:i|we|they|why)\s+)\b(?:don'?t|do not)\b(?!\s+(?:know|think|understand|care|have|see|want to wait))|(?<!\b(?:i|we|you|u|he|she|they|it|that|this)\s+)\bnever\b|\balways\b|\basap\b|\bmake it\b|\bi'?d like\b|\bhave (?:it|them|the \w+|\w+ bot)\b/i;

const VERBS =
  "add|analy[sz]e|archive|ask|audit|build|change|check|clean(?:up)?|close|commit|configure|continue|create|debug|delete|deploy|disable|do|draft|drop|enable|find|finish|fix|get|give|have|implement|install|kill|look|make|merge|migrate|move|open|plan|post|prove|publish|pull|push|put|reduce|refactor|remove|rename|research|restart|restore|resume|review|route|run|sanity|schedule|send|set|setup|ship|show|start|stop|summari[sz]e|switch|test|track|try|turn|undo|update|upgrade|use|verify|wire|write|go|keep|bring|cut|tell|surface|organi[sz]e|ensure|figure|investigate|measure|compare|apply|rebuild|re-?run|retry|hook";

const IMPERATIVE_RE = new RegExp(
  `^(?:(?:ok(?:ay)?|cool|yo|hey|so|now|then|first|also|and|but|ya|yeah|yes|no|pls|please|bruh|bro|dude|lol|lmao|ugh|just|quick|quickly)[\\s,&!.]+)*(?:${VERBS})\\b`,
  "i",
);

const NOUN_PHRASE_HEADING_RE =
  /^\s*(?:research|audit|plan|build|test|check|review|track|run|change|fix|update|install|setup|deploy|move|push|pull|commit|merge|drop|close|show|open)\s+(?:engine|report|summary|status|note|notes|doc|docs|result|results|log|logs|output|topic|overview|brief)\b/i;

const CLAUSE_VERB_RE = new RegExp(`(?:^|[.!?;\n]\\s*)(?:${VERBS})\\b`, "i");

const QUESTION_RE =
  /^(?:(?:ok(?:ay)?|cool|yo|hey|so|and|but|ya|yeah)[\s,&!.]+)*(?:what|why|how|when|where|who|which|is|are|was|were|did|does|do|has|have|had|whats|what's|hows|wheres|isnt|isn't|any|will|would|could|should)\b/i;

const QUICK_Q_RE = /^\s*(?:(?:ok(?:ay)?|so|yo|hey)[\s,]+)?(?:quick|one|small|a)?\s*question\b/i;

const URGENT_RE =
  /(?:^|\s)#1\b|\basap\b|\burgent\b|\bimmediately\b|\bright now\b|\bnow\b(?!\s+(?:that|is|are|i))/i;

const DROP_RE =
  /\b(?:drop|kill|cancel|abandon|forget)\s+(?:it|that|this|the ask|(t_[0-9a-f]{8}))\b/i;

const NEGATED_DROP_RE =
  /\b(?:do\s+not|don'?t|dont|not|never)\s+(?:(?:please|pls|plz|just|actually|even|ever)\s+)*(?:drop|kill|cancel|abandon|forget)\b/i;

const DROP_REPLACEMENT_RE = new RegExp(`\\b(?:instead|(?:and|then)\\s+(?:${VERBS}))\\b`, "i");

const PASTED_DOC_HEAD_RE =
  /^\s*(?:#{1,6}\s|```|---+|===+|\[|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}|diff --git\b|Traceback\b|Error:|at\s+\S+\s+\()/m;

const CORRECTION_RE = /^\w+\*+$/;

const PREAMBLE_RE = /^\s*(?:STANDING RULE FROM KEVIN|Kevin's standing rule)/i;

const CLAUSE_SPLIT_RE =
  /(?<=[.!?])\s+|\n+|;\s*|\s+&\s*|(?<=\w)&(?=\w)|,?\s+and then\s+|,?\s+also\s+|,\s+and\s+|\s+(?:but|plus)\s+(?=\w)|\s+then\s+(?=[a-z]+\b)/gi;

const UNICODE_WORD_RE = /[\p{L}\p{N}_]+/gu;

const CONTINUATION_FILLER_RE =
  /^(?:(?:please|pls|plz)\s+)?(?:(?:do\s+not|don'?t|dont|never)\s+(?:drop|cancel|stop|abandon|kill)\s+(?:it|that|this|the ask)|(?:just\s+)?(?:keep\s+(?:going|working)|continue(?:\s+working)?)(?:\s+on\s+(?:it|that|this))?)[\s.!]*$/i;

const HERMES_OR_T3_THING_RE =
  /\b(?:hermes|gateway|plugins?|hooks?|kanban|dispatcher|cards?|profiles?|config(?:uration)?|cron|skills?|launchd|ask-intake|ask-gate|north-star|steward|sysgraph|t3code|t3)\b/i;

const CHANGE_SIGNAL_RE =
  /\b(?:change[sd]?|changing|fix(?:es)?|add|update|make|implement|remove|disable|enable|edit|patch|rewrite|switch|set|stop|build|wire|hook|configure|install|create|delete|rename|merge|migrate|refactor|bump|deploy|turn off|should(?:n'?t)?|must|needs? to|have to|let'?s|want|wanna)\b/i;

const OUTLIVES_TURN_RE =
  /\b(?:overnight|tomorrow|nightly|daily|weekly|every (?:day|hour|night|morning|week|\d+)|monitor|(?:wait|keep running|run|monitor|watch)\s+until|whenever|in the background|keep (?:an eye|watching|track)|track|other bots?|another (?:bot|machine|host|box)|other machines?|on (?:the )?(?:pc|studio|boat)|@pc|all (?:the )?(?:repos|projects|tasks|sessions|prs)|research(?!\s+(?:engine|report|summary|paper|note|doc|topic)\b)|audit|migrate|set ?up|build|deploy|roll ?out|autonomously|continuously)\b/i;

const MACHINE_WORK_RE =
  /\b(?:make|fix|set ?up|get|configure|install|connect|wire up|hook (?:up|into)|enable|merge|delete|refactor|implement|build|add|remove|verify|test|stop|update|switch|change|deploy|restart|migrate|port|replace|upgrade)\s+(?!sure\b)(?!(?:it|this|that|them|these|those)\b(?!\s+so\b))\w+(?:\s+so\b)?/i;

const EXPLICIT_CHANGE_ACTION_RE =
  /\b(?:fix|build|implement|add|change|edit|patch|update|remove|delete|wire|create|merge|push|commit|deploy|refactor|migrate|install|enable|disable|set ?up|hook|make|write|port|replace|upgrade|clean ?up|strip|cut|ship|revert|restore|configure|switch)\b/i;

const READ_ONLY_INTENT_RE =
  /\b(?:do\s+not|don'?t|dont|no|never|without)\s+(?:make\s+any\s+|making\s+any\s+)?(?:edit|edits|editing|modify|modifying|change|changes|changing|write|writing|deploy|deploying|commit|committing|push|pushing|restart|restarting|mutate|mutating)\b|\bread[- ]only\b|\b(?:cold\s+diff|audit\s+only|review\s+only|just\s+(?:audit|review|check|inspect|read|explain|answer|summarize|look)|only\s+(?:read|audit|review|inspect|check|explain))\b/i;

const NEGATED_CHANGE_CLAUSE_RE =
  /\b(?:do\s+not|don'?t|dont|no|never|without)\s+(?:make\s+any\s+|making\s+any\s+)?(?:fix|build|implement|add|change|changes|changing|edit|edits|editing|patch|update|remove|delete|wire|create|merge|push|commit|deploy|refactor|migrate|install|enable|disable|make|write|port|replace|upgrade|configure|switch|modify|modifying|restart|mutate)\b/gi;

const PERMISSION_DEFLECTION_RE =
  /\b(?:want me to|should i|would you like me to|let me know if you want|say go\b|ready for me to|shall i|if you'd like,? i can|would you prefer i)\b/i;

const NON_EDIT_MUTATION_CMD_RE =
  /\b(?:git\s+(?:commit|push|merge|rebase|cherry-pick|checkout|branch|worktree|tag|reset)|gh\s+(?:pr|issue|release)\s+(?:create|merge|close|edit|comment|review)|hermes\s+kanban\s+(?:create|edit|comment|complete|archive|assign|request-review|block|link)|launchctl\s+(?:load|unload|kickstart|bootstrap|bootout)|pc\s+deploy|(?:pnpm|npm|bun)\s+(?:test|run|exec|build|install|ci|check|lint|typecheck|vitest)\b|cargo\s+(?:test|build|check|clippy|run|fmt)\b|pytest\b|vitest\b|vp\s+(?:test|lint|fmt|check|run)\b|ask_review\.py\s+(?:set-check|submit|check|drop)\b|apply_patch)\b/i;

const MUTATING_DYNAMIC_TOOL_RE =
  /(?:pull_request_merge|pull_request_create|pull_request_review|schedule_task|delegate_task|t3_thread_launch|t3_mcp_server_update|write_file|edit_file)$/i;

const ASK_CONTRACT_FENCE_RE = new RegExp(`\`\`\`${ASK_CONTRACT_FENCE}\\n([\\s\\S]*?)\\n\`\`\``);
const ASK_QUOTE_RE = /<!-- ask-quote -->\n([\s\S]*?)\n<!-- \/ask-quote -->/;
const DEFAULT_CHECK_PREFIX_RE =
  /^kanban-ro\s+t_[0-9a-f]{8}\s+(?:--check-item\s+\d+|--comments\s+\|\s+grep\s+-Eq\b)/;

const AMBIENT_EVIDENCE_PATHS = new Set([
  "/",
  "/dev/null",
  "/dev/zero",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/random",
  "/dev/urandom",
  "/etc/hosts",
  "/etc/passwd",
  "/etc/group",
  "/etc/os-release",
  "/bin/sh",
  "/bin/bash",
  "/bin/true",
  "/usr/bin/true",
  "/usr/bin/env",
  "/tmp",
  "/var/tmp",
]);
const CARD_REF_RE = /\bt_[0-9a-f]{8}\b/;
const URL_REF_RE = /https?:\/\/[A-Za-z0-9._-]+(?::\d+)?(?:\/\S*)?/;
const SHA_REF_RE = /\b(?=[0-9a-f]{7,40}\b)(?=[0-9a-f]*[0-9])[0-9a-f]{7,40}\b/;
const PR_REF_RE = /(?:[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)?#\d+\b/;
const ABS_PATH_RE = /(?:^|[\s'"`(])((?:~|\.{1,2})?\/[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@+-]+)*)/g;
const REL_PATH_RE = /(?<![/A-Za-z0-9._-])[A-Za-z0-9._-]+\/[A-Za-z0-9._/@+-]+\b/g;
const FILE_EXT_RE =
  /\b[A-Za-z0-9._-]+\.(?:py|ts|tsx|js|jsx|mjs|cjs|json|jsonl|ya?ml|md|sh|cmd|txt|log|html|css|sql|toml|rs|go|plist|conf)\b/i;

const PASTED_DOC_CHARS = 1500;
const FOLLOWUP_NEW_ASK_WORDS = 6;
const LONG_REQUEST_WORDS = 40;
const DUP_MIN_CHARS = 30;
const SHALLOW_MAX_TOOLS = 5;
const SHALLOW_DEFLECTION_MAX_TOOLS = 8;
const TERMINAL_CARD_STATUSES = new Set(["done", "archived"]);

export function sha256Hex(text: string): string {
  return NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** Strips T3 inline `[Assistant quote](t3-citation://...)` reply markup so only the user's words remain. */
export function stripT3InlineCitations(text: string): string {
  return text.replace(T3_CITATION_RE, "").trim();
}

function sanitizeKanbanKeyPart(raw: string): string {
  const cleaned = raw.trim().replace(/[:\s]+/g, "_");
  return cleaned || "unknown";
}

/**
 * Matches `ask_core.INTAKE_KEY_RE` (`^ask:(?!t_[0-9a-f]{8}:)[^:\s]+:[^:\s]+$`) so `owner_of()`
 * resolves to `t3` and `reviewer_for()` resolves to `matt`.
 */
export function kanbanIdempotencyKeyForThread(threadId: string, cycleId?: string): string {
  const tid = sanitizeKanbanKeyPart(threadId).replace(/~/g, "_");
  if (!cycleId) return `${ASK_KEY_PREFIX}${HERMES_KANBAN_T3_ASSIGNEE}:${tid}`;
  const cleaned = sanitizeKanbanKeyPart(cycleId).replace(/~/g, "_");
  const suffix =
    cleaned.length <= 16 ? cleaned : `${cleaned.slice(0, 8)}_${sha256Hex(cleaned).slice(0, 8)}`;
  return `${ASK_KEY_PREFIX}${HERMES_KANBAN_T3_ASSIGNEE}:${tid}~${suffix}`;
}

export function threadIdFromAskKey(idempotencyKey: string | null | undefined): string | null {
  if (!idempotencyKey) return null;
  const prefix = `${ASK_KEY_PREFIX}${HERMES_KANBAN_T3_ASSIGNEE}:`;
  if (!idempotencyKey.startsWith(prefix)) return null;
  const rest = idempotencyKey.slice(prefix.length).trim();
  if (!rest) return null;
  const sep = rest.indexOf("~");
  return (sep === -1 ? rest : rest.slice(0, sep)) || null;
}

export function isTerminalKanbanStatus(status: string | null | undefined): boolean {
  return TERMINAL_CARD_STATUSES.has((status ?? "").toLowerCase());
}

function isImperativeClause(text: string): boolean {
  return IMPERATIVE_RE.test(text) && !NOUN_PHRASE_HEADING_RE.test(text);
}

export function hasDirectiveSignal(text: string): boolean {
  const t = stripT3InlineCitations(text);
  return Boolean(t) && (ASK_PHRASE_RE.test(t) || isImperativeClause(t));
}

export function extractDropTargetCardId(text: string): string | null {
  const t = stripT3InlineCitations(text);
  if (classifyHumanMessage(t).kind !== "drop") return null;
  const dropMatch = DROP_RE.exec(t);
  return dropMatch?.[1] ?? null;
}

export function classifyHumanMessage(text: string): {
  readonly kind: HermesAskMessageKind;
  readonly why: string;
} {
  const t = stripT3InlineCitations(text);
  if (!t) return { kind: "chat", why: "empty" };
  if (t.startsWith("/")) return { kind: "chat", why: "slash command" };
  if (RELAY_RE.test(t)) return { kind: "relay", why: "system or bot relay" };
  const dropMatch = DROP_RE.exec(t);
  if (dropMatch && t.length < 200 && !NEGATED_DROP_RE.test(t)) {
    const afterDrop = t.slice(dropMatch.index + dropMatch[0].length).trim();
    if (!afterDrop || !DROP_REPLACEMENT_RE.test(afterDrop)) {
      return { kind: "drop", why: `drop phrase "${dropMatch[0]}"` };
    }
  }
  if (CORRECTION_RE.test(t)) return { kind: "chat", why: "correction" };
  if (CHAT_RE.test(t)) return { kind: "chat", why: "acknowledgement" };
  if (t.length > PASTED_DOC_CHARS) {
    const head = t.slice(0, 300);
    const hasHeadDirective =
      ASK_PHRASE_RE.test(head) || isImperativeClause(head) || CLAUSE_VERB_RE.test(head);
    if (
      t.startsWith("#") ||
      PASTED_DOC_HEAD_RE.test(t.slice(0, 200)) ||
      (t.split("\n").length > 16 && !hasHeadDirective)
    ) {
      return { kind: "context", why: "pasted document" };
    }
  }
  const lead = FOLLOW_LEAD_RE.exec(t);
  const words = t.match(/[\p{L}\p{N}_'#]+/gu) ?? [];
  const clauseVerbMatch = CLAUSE_VERB_RE.test(t) && !NOUN_PHRASE_HEADING_RE.test(t);
  const asks = ASK_PHRASE_RE.test(t) || isImperativeClause(t) || clauseVerbMatch;
  if (QUICK_Q_RE.test(t) && !ASK_PHRASE_RE.test(t)) {
    return { kind: "question", why: 'leading "quick question", no request phrase' };
  }
  if (QUESTION_RE.test(t) && t.includes("?") && !ASK_PHRASE_RE.test(t) && !isImperativeClause(t)) {
    return { kind: "question", why: "leading question without directive" };
  }
  if (lead && (!asks || words.length <= FOLLOWUP_NEW_ASK_WORDS)) {
    return { kind: "followup", why: `follow-up lead "${lead[0].trim()}"` };
  }
  if (asks) {
    return { kind: "ask", why: lead ? "follow-up with new request" : "request phrase" };
  }
  if (QUESTION_RE.test(t) || t.endsWith("?")) {
    return { kind: "question", why: "pure question" };
  }
  if (words.length <= 4) return { kind: "chat", why: "short, no request phrase" };
  if (words.length <= 10) return { kind: "followup", why: "short follow-up context" };
  return { kind: "ask", why: "statement with no question form" };
}

function utf16ToCodePointIndex(text: string): Int32Array {
  const map = new Int32Array(text.length + 1);
  let cp = 0;
  let i = 0;
  while (i < text.length) {
    map[i] = cp;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        map[i + 1] = cp;
        i += 2;
        cp += 1;
        continue;
      }
    }
    i += 1;
    cp += 1;
  }
  map[text.length] = cp;
  return map;
}

/**
 * Verbatim spans matching `ask_core.clauses(text)`.
 * `start` and `end` are Unicode code-point indices so Python `quote[start:end] == quote` holds
 * even when Kevin's message contains emoji or other non-BMP characters.
 */
export function extractAskClauses(
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number; readonly quote: string }> {
  const cpMap = utf16ToCodePointIndex(text);
  const out: Array<{ utf16Start: number; start: number; end: number; quote: string }> = [];
  const matches = [...text.matchAll(CLAUSE_SPLIT_RE)];
  let pos = 0;
  let pendingUtf16Start: number | null = null;

  for (let i = 0; i <= matches.length; i += 1) {
    const match = matches[i];
    const end = match?.index ?? text.length;
    const seg = text.slice(pos, end);
    const lstrip = seg.length - seg.trimStart().length;
    const span = seg.trim();
    const wordCount = (span.match(UNICODE_WORD_RE) ?? []).length;

    if (wordCount >= 2 || (wordCount >= 1 && isImperativeClause(span))) {
      const utf16Start = pendingUtf16Start ?? pos + lstrip;
      const utf16End = pos + lstrip + span.length;
      out.push({
        utf16Start,
        start: cpMap[utf16Start]!,
        end: cpMap[utf16End]!,
        quote: text.slice(utf16Start, utf16End),
      });
      pendingUtf16Start = null;
    } else if (span && out.length > 0) {
      const prev = out[out.length - 1]!;
      const nextUtf16End = pos + lstrip + span.length;
      out[out.length - 1] = {
        utf16Start: prev.utf16Start,
        start: prev.start,
        end: cpMap[nextUtf16End]!,
        quote: text.slice(prev.utf16Start, nextUtf16End),
      };
    } else if (span && pendingUtf16Start === null) {
      pendingUtf16Start = pos + lstrip;
    }

    pos = match ? (match.index ?? 0) + match[0].length : text.length;
  }

  if (out.length === 0 && text.trim()) {
    const utf16Start = text.length - text.trimStart().length;
    const trimmed = text.trim();
    const utf16End = utf16Start + trimmed.length;
    out.push({
      utf16Start,
      start: cpMap[utf16Start]!,
      end: cpMap[utf16End]!,
      quote: trimmed,
    });
  }
  return out.map(({ start, end, quote }) => ({ start, end, quote }));
}

/**
 * Mirrors `ask_core.trackable(text)`: only complex/multi-step work, work that outlives the turn,
 * concrete build/fix/hook/merge jobs, or Hermes/T3 changes earn a Kanban card. Pure rants, vents,
 * questions, and one-line acknowledgements stay off the board to prevent rot.
 */
export function isTrackableAsk(text: string): {
  readonly trackable: boolean;
  readonly why: string;
} {
  const t = stripT3InlineCitations(text);
  if (!t) return { trackable: false, why: "empty" };
  const words = t.match(/[\p{L}\p{N}_'#]+/gu) ?? [];
  const asked = ASK_PHRASE_RE.test(t);
  const imperative = isImperativeClause(t);
  if ((t.endsWith("?") || (QUESTION_RE.test(t) && t.includes("?"))) && !asked && !imperative) {
    return { trackable: false, why: "question without directive" };
  }
  const requests = extractAskClauses(t).filter(
    (clause) =>
      !CONTINUATION_FILLER_RE.test(clause.quote) &&
      (isImperativeClause(clause.quote) || ASK_PHRASE_RE.test(clause.quote)),
  );
  if (HERMES_OR_T3_THING_RE.test(t) && CHANGE_SIGNAL_RE.test(t) && (requests.length > 0 || asked)) {
    return { trackable: true, why: "change to Hermes or T3" };
  }
  if (requests.length >= 2) {
    return { trackable: true, why: `multi-step work (${requests.length} requests)` };
  }
  const outlives = OUTLIVES_TURN_RE.exec(t);
  if (requests.length > 0 && outlives) {
    return { trackable: true, why: `work outliving the turn ("${outlives[0]}")` };
  }
  const job = MACHINE_WORK_RE.exec(t);
  if (requests.length > 0 && (asked || imperative) && job) {
    return { trackable: true, why: `concrete task ("${job[0].trim()}")` };
  }
  if (requests.length > 0 && words.length >= LONG_REQUEST_WORDS) {
    return { trackable: true, why: `long directive (${words.length} words)` };
  }
  return { trackable: false, why: "not complex tracked work or Hermes/T3 change" };
}

export function defaultDoneCheckForItem(cardId: string, n: number): string {
  return `kanban-ro ${cardId} --check-item ${n}`;
}

export function buildAskContract(quote: string, cardId?: string): HermesAskContract {
  const clauses = extractAskClauses(quote);
  return {
    version: ASK_CONTRACT_VERSION,
    quote_sha: sha256Hex(quote),
    accepted: null,
    items: clauses.map((clause, idx) => {
      const n = idx + 1;
      return {
        n,
        start: clause.start,
        end: clause.end,
        quote: clause.quote,
        done_check: cardId ? defaultDoneCheckForItem(cardId, n) : null,
        status: "open",
      };
    }),
  };
}

export function quoteBlock(quote: string): string {
  return `<!-- ask-quote -->\n${quote}\n<!-- /ask-quote -->`;
}

export function renderAskCardBody(
  quote: string,
  meta: {
    readonly threadId: string;
    readonly messageId: string;
    readonly platform: string;
    readonly key: string;
    readonly tsMs: number;
    readonly followupTo?: string;
  },
  contract: HermesAskContract,
): string {
  const when = `${DateTime.formatIso(DateTime.makeUnsafe(meta.tsMs)).replace("T", " ").slice(0, 16)} UTC`;
  const lines = [
    `Kevin, ${meta.platform || "web"} to ${HERMES_KANBAN_T3_ASSIGNEE}, ${when}, verbatim:`,
    "",
    quoteBlock(quote),
    "",
    `ask: profile=${HERMES_KANBAN_T3_ASSIGNEE} session=${meta.threadId} message=${meta.messageId} turn=- key=${meta.key}`,
    "",
    ...(meta.followupTo
      ? [
          `follow-up to ${meta.followupTo} (Kevin's earlier ask in this session; this message carries its own request, so it has its own contract)`,
          "",
        ]
      : []),
    "## Contract (one item per clause; each quotes its span of the words above)",
    "",
    ...contract.items.map(
      (item) => `${item.n}. "${item.quote}" -> done-check: ${item.done_check ?? "NOT SET"}`,
    ),
    "",
    "## Rules (enforced by plugins/ask-intake, not by goodwill)",
    "- Work cards are PARENTS of this card: `hermes kanban --board <b> link <work-card> <this-card>`.",
    '- Every item starts with a default done-check (a comment `ITEM <n> DONE: <evidence>` citing a card, sha, URL or path). Replace it with a sharper one: `python3 tools/ask_review.py set-check <this-card> <n> "<shell command>"`.',
    "- Close only with `python3 tools/ask_review.py submit <this-card>`; an independent reviewer re-runs every check. A missing or failing item sends it back automatically.",
    "- Kevin's follow-ups land here as comments. Only review or Kevin's \"drop it\" closes this card.",
    "",
    `\`\`\`${ASK_CONTRACT_FENCE}`,
    JSON.stringify(contract, null, 1),
    "```",
  ];
  return `${lines.join("\n")}\n`;
}

export function formatAskCardTitle(quote: string): string {
  const clean = stripT3InlineCitations(quote);
  const lines = clean
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const body = lines.filter((line) => !PREAMBLE_RE.test(line));
  const one = (body.length > 0 ? body : lines).join(" ").replace(/\s+/g, " ").trim();
  const clipped = one.length <= 90 ? one : `${one.slice(0, 89)}\u2026`;
  return `ask: ${clipped || "T3 request"}`;
}

export function priorityForAsk(quote: string): number {
  return URGENT_RE.test(stripT3InlineCitations(quote)) ? 9 : 5;
}

export function askFingerprint(text: string): string {
  const clean = stripT3InlineCitations(text);
  const lines = clean.split("\n").filter((line) => !PREAMBLE_RE.test(line));
  const fp = lines.join(" ").toLowerCase().replace(/\W+/g, " ").trim();
  return fp.length >= DUP_MIN_CHARS ? fp : "";
}

function parseAskContractFromBody(body: string): HermesAskContract | null {
  const match = ASK_CONTRACT_FENCE_RE.exec(body);
  if (!match?.[1]) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (!Array.isArray(rec["items"])) return null;
    const items: HermesAskClause[] = [];
    for (const raw of rec["items"]) {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      const n = typeof item["n"] === "number" ? item["n"] : 0;
      const quote = typeof item["quote"] === "string" ? item["quote"] : "";
      if (n <= 0 || !quote) continue;
      items.push({
        n,
        start: typeof item["start"] === "number" ? item["start"] : 0,
        end: typeof item["end"] === "number" ? item["end"] : quote.length,
        quote,
        done_check: typeof item["done_check"] === "string" ? item["done_check"] : null,
        status: "open",
      });
    }
    return {
      version: ASK_CONTRACT_VERSION,
      quote_sha: typeof rec["quote_sha"] === "string" ? rec["quote_sha"] : "",
      accepted: null,
      items,
    };
  } catch {
    return null;
  }
}

export function parseAskContractQuoteSha(body: string): string | null {
  const contract = parseAskContractFromBody(body);
  return contract && contract.quote_sha ? contract.quote_sha : null;
}

export function hasMissingDoneChecks(body: string): boolean {
  const contract = parseAskContractFromBody(body);
  if (contract === null || contract.items.length === 0) return false;
  return contract.items.some((item) => !(item.done_check ?? "").trim());
}

export function extractAskQuoteFromBody(body: string): string | null {
  return ASK_QUOTE_RE.exec(body)?.[1] ?? null;
}

function hasRealEvidenceArtifact(evidence: string): boolean {
  const s = evidence.trim();
  if (!s) return false;
  if (CARD_REF_RE.test(s) || URL_REF_RE.test(s) || SHA_REF_RE.test(s) || PR_REF_RE.test(s)) {
    return true;
  }
  for (const match of s.matchAll(ABS_PATH_RE)) {
    const raw = (match[1] ?? "").replace(/[.,;:)\]}'"]+$/, "");
    const norm = raw.replace(/\/+$/, "") || "/";
    if (AMBIENT_EVIDENCE_PATHS.has(norm)) continue;
    if (norm.replace(/^[/~.]+/, "").includes("/") || FILE_EXT_RE.test(norm)) {
      return true;
    }
  }
  for (const match of s.matchAll(REL_PATH_RE)) {
    const raw = match[0].replace(/[.,;:)\]}'"]+$/, "");
    if (raw && !raw.startsWith("http:") && !raw.startsWith("https:")) {
      return true;
    }
  }
  return FILE_EXT_RE.test(s);
}

export function findUnverifiedContractItems(
  body: string,
  comments: ReadonlyArray<HermesKanbanCommentRow>,
  owner: string = HERMES_KANBAN_T3_ASSIGNEE,
): {
  readonly total: number;
  readonly unverifiedItems: ReadonlyArray<HermesAskClause>;
} {
  const contract = parseAskContractFromBody(body);
  if (contract === null || contract.items.length === 0) {
    return { total: 0, unverifiedItems: [] };
  }
  const allowedAuthors = new Set([owner.trim().toLowerCase(), "kevin"]);
  const trustedLines: string[] = [];
  for (const comment of comments) {
    if (!allowedAuthors.has(comment.author.trim().toLowerCase())) continue;
    for (const line of comment.body.split("\n")) {
      trustedLines.push(line);
    }
  }
  const unverified: HermesAskClause[] = [];
  for (const item of contract.items) {
    const dc = (item.done_check ?? "").trim();
    if (!dc) {
      unverified.push(item);
      continue;
    }
    if (DEFAULT_CHECK_PREFIX_RE.test(dc)) {
      const doneLineRe = new RegExp(`^\\s*(?:[-*]\\s+)?ITEM\\s+${item.n}\\s+DONE:\\s+(.+)$`);
      const matched = trustedLines.some((line) => {
        const m = doneLineRe.exec(line);
        return m?.[1] !== undefined && hasRealEvidenceArtifact(m[1]);
      });
      if (!matched) {
        unverified.push(item);
      }
    }
  }
  return { total: contract.items.length, unverifiedItems: unverified };
}

/** True strictly for messages typed by a person on web/mobile, never agent/system/relay/guest turns. */
export function isHumanSurfaceUserMessage(
  message: Pick<
    OrchestrationV2ConversationMessage,
    | "role"
    | "createdBy"
    | "creationSource"
    | "scheduledTaskId"
    | "senderThreadId"
    | "linkedSender"
    | "delegatedCompletion"
    | "idleCompaction"
    | "notification"
    | "workflowScript"
    | "context"
  >,
): boolean {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined &&
    message.linkedSender === undefined &&
    message.delegatedCompletion === undefined &&
    message.idleCompaction === undefined &&
    message.notification === undefined &&
    message.workflowScript === undefined &&
    message.context?.guest === undefined
  );
}

/**
 * 0ms deterministic B3 shallow-exit detector: fires when an explicit change/fix/build directive
 * completes with 0 file edits and shallow tool activity (<=5 tools without a mutation command, or
 * <=8 tools when the assistant paused to ask permission). Deep runs (>8 tools) never bounce here.
 */
export function detectShallowExit(input: {
  readonly userText: string;
  readonly assistantText: string;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly hasPendingRuntimeRequest: boolean;
  readonly hasQueuedRuns: boolean;
}): ShallowExitDecision {
  if (input.hasPendingRuntimeRequest) {
    return { triggered: false, reason: "pending runtime request" };
  }
  if (input.hasQueuedRuns) {
    return { triggered: false, reason: "queued run already waiting" };
  }
  const trimmed = stripT3InlineCitations(input.userText);
  if (READ_ONLY_INTENT_RE.test(trimmed)) {
    return { triggered: false, reason: "read-only or no-edit instruction" };
  }
  const classification = classifyHumanMessage(trimmed);
  if (classification.kind !== "ask") {
    return { triggered: false, reason: `not an ask (${classification.kind})` };
  }
  const positiveText = trimmed.replace(NEGATED_CHANGE_CLAUSE_RE, " ");
  if (!EXPLICIT_CHANGE_ACTION_RE.test(positiveText)) {
    return { triggered: false, reason: "no explicit change verb" };
  }
  if (
    (trimmed.endsWith("?") || (QUESTION_RE.test(trimmed) && trimmed.includes("?"))) &&
    !ASK_PHRASE_RE.test(trimmed) &&
    !isImperativeClause(trimmed)
  ) {
    return { triggered: false, reason: "question without directive" };
  }

  let editCount = 0;
  let toolCount = 0;
  let hasSuccessfulMutationCmd = false;

  for (const item of input.turnItems) {
    if (item.type === "file_change") {
      toolCount += 1;
      if (item.status === "completed") {
        editCount += 1;
      }
    } else if (item.type === "checkpoint") {
      const cpFiles = item.files.length > 0 ? item.files.length : (item.filesTotal?.count ?? 0);
      if (cpFiles > 0) editCount += cpFiles;
    } else if (item.type === "command_execution") {
      toolCount += 1;
      const ok =
        item.status === "completed" &&
        (item.exitCode === undefined || item.exitCode === 0) &&
        item.outputIndicatesFailure !== true;
      if (ok && NON_EDIT_MUTATION_CMD_RE.test(item.input)) {
        hasSuccessfulMutationCmd = true;
      }
    } else if (
      item.type === "file_search" ||
      item.type === "web_search" ||
      item.type === "subagent" ||
      item.type === "dynamic_tool" ||
      item.type === "todo_list" ||
      item.type === "thread_created" ||
      item.type === "handoff" ||
      item.type === "fork"
    ) {
      toolCount += 1;
      if (
        item.type === "dynamic_tool" &&
        item.status === "completed" &&
        item.toolName !== null &&
        MUTATING_DYNAMIC_TOOL_RE.test(item.toolName)
      ) {
        hasSuccessfulMutationCmd = true;
      }
    }
  }

  const permissionDeflection = PERMISSION_DEFLECTION_RE.test(input.assistantText);
  if (editCount > 0) {
    return { triggered: false, reason: `edited ${editCount} file(s)` };
  }
  if (toolCount > SHALLOW_DEFLECTION_MAX_TOOLS) {
    return { triggered: false, reason: `deep run (${toolCount} tool calls)` };
  }
  if (toolCount > SHALLOW_MAX_TOOLS && !permissionDeflection) {
    return { triggered: false, reason: `deep run (${toolCount} tool calls)` };
  }
  if (hasSuccessfulMutationCmd && !permissionDeflection) {
    return { triggered: false, reason: "mutation or verification command succeeded" };
  }
  return {
    triggered: true,
    reason: permissionDeflection
      ? `explicit change ask ended with 0 edits and permission pause (${toolCount} tools)`
      : `explicit change ask ended with 0 edits and ${toolCount} tool calls`,
    editCount,
    toolCount,
    permissionDeflection,
  };
}

export function resolveHermesKanbanHome(
  environment: NodeJS.ProcessEnv = process.env,
  homedir: string = NodeOS.homedir(),
): string {
  const explicit =
    environment["HERMES_KANBAN_HOME"]?.trim() || environment["ASK_KANBAN_HOME"]?.trim();
  if (explicit) {
    if (explicit === "~") return homedir;
    if (explicit.startsWith("~/")) return NodePath.join(homedir, explicit.slice(2));
    return explicit;
  }
  return resolveHermesHome(environment, homedir);
}

export function resolveAsksIntakeStateDir(
  environment: NodeJS.ProcessEnv = process.env,
  homedir: string = NodeOS.homedir(),
): string {
  const explicit = environment["ASK_INTAKE_STATE"]?.trim();
  if (explicit) {
    if (explicit === "~") return homedir;
    if (explicit.startsWith("~/")) return NodePath.join(homedir, explicit.slice(2));
    return explicit;
  }
  return NodePath.join(homedir, ".local", "state", "asks", "intake");
}

export function resolveAskReviewScriptPath(
  environment: NodeJS.ProcessEnv = process.env,
  homedir: string = NodeOS.homedir(),
): string | null {
  const explicit = environment["T3_ASK_REVIEW_SCRIPT"]?.trim();
  if (explicit) {
    const resolved = explicit.startsWith("~/")
      ? NodePath.join(homedir, explicit.slice(2))
      : explicit;
    return NodeFS.existsSync(resolved) ? resolved : null;
  }
  const defaultPath = NodePath.join(
    homedir,
    "workspace",
    "repos",
    "home",
    "tools",
    "ask_review.py",
  );
  return NodeFS.existsSync(defaultPath) ? defaultPath : null;
}

export function validateAskReviewScript(scriptPath: string | null): {
  readonly ok: boolean;
  readonly reason: string;
} {
  if (!scriptPath) {
    return { ok: false, reason: "ask_review.py path not found" };
  }
  try {
    const src = NodeFS.readFileSync(scriptPath, "utf8");
    if (!src.includes("def _submit_actor") || !src.includes("EXTERNAL_HARNESS_OWNERS")) {
      return {
        ok: false,
        reason: `${scriptPath} predates T3 external-harness ownership (missing _submit_actor / EXTERNAL_HARNESS_OWNERS); deploy kvnloo/home first`,
      };
    }
    return { ok: true, reason: "compatible" };
  } catch (err) {
    return { ok: false, reason: `unable to read ${scriptPath}: ${String(err)}` };
  }
}

export function resolveHermesKanbanBinary(
  settingsBinaryPath: string | null | undefined,
  environment: NodeJS.ProcessEnv = process.env,
  homedir: string = NodeOS.homedir(),
): string {
  const configured = settingsBinaryPath?.trim();
  if (configured && configured !== "hermes") return configured;
  const envBin = environment["HERMES_BIN"]?.trim();
  if (envBin) return envBin;
  const localBin = NodePath.join(homedir, ".local", "bin", "hermes");
  if (NodeFS.existsSync(localBin)) return localBin;
  return configured || "hermes";
}

type PathProbe =
  | { readonly kind: "missing" }
  | { readonly kind: "file" }
  | { readonly kind: "directory" }
  | { readonly kind: "other"; readonly detail: string }
  | { readonly kind: "error"; readonly error: string };

function probePath(filePath: string): PathProbe {
  let lstat: NodeFS.Stats;
  try {
    lstat = NodeFS.lstatSync(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") return { kind: "missing" };
    return { kind: "error", error: `${filePath}: ${String(err)}` };
  }
  if (lstat.isSymbolicLink()) {
    try {
      const stat = NodeFS.statSync(filePath);
      if (stat.isDirectory()) return { kind: "directory" };
      if (stat.isFile()) return { kind: "file" };
      return { kind: "other", detail: `${filePath} symlink target is neither file nor directory` };
    } catch (err) {
      return { kind: "error", error: `${filePath} symlink unavailable: ${String(err)}` };
    }
  }
  if (lstat.isDirectory()) return { kind: "directory" };
  if (lstat.isFile()) return { kind: "file" };
  return { kind: "other", detail: `${filePath} is neither file nor directory` };
}

function probeErrorMessage(
  filePath: string,
  expected: "file" | "directory",
  probe: PathProbe,
): string {
  if (probe.kind === "error") return probe.error;
  if (probe.kind === "other") return probe.detail;
  return `${filePath}: expected ${expected}, found ${probe.kind}`;
}

export function hasLocalHermesKanbanStore(kanbanHome: string): boolean {
  const homeProbe = probePath(kanbanHome);
  if (homeProbe.kind === "missing") return false;
  if (homeProbe.kind !== "directory") return true;
  if (probePath(NodePath.join(kanbanHome, "kanban.db")).kind !== "missing") return true;
  const kanbanProbe = probePath(NodePath.join(kanbanHome, "kanban"));
  if (kanbanProbe.kind !== "missing" && kanbanProbe.kind !== "directory") return true;
  if (probePath(NodePath.join(kanbanHome, "kanban", "boards")).kind !== "missing") return true;
  return false;
}

/** Drops Hermes worker-fence env markers so T3 never files a card "as" a Hermes worker run. */
export function sanitizeHermesKanbanEnv(
  baseEnv: NodeJS.ProcessEnv,
  kanbanHome: string,
  intakeStateDir: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (
      v !== undefined &&
      k !== "HERMES_KANBAN_TASK" &&
      k !== "HERMES_KANBAN_DB" &&
      k !== "HERMES_KANBAN_BOARD" &&
      k !== "HERMES_KANBAN_WORKSPACE" &&
      k !== "HERMES_KANBAN_BRANCH" &&
      k !== "HERMES_KANBAN_RUN_ID" &&
      k !== "HERMES_PROFILE" &&
      k !== "HERMES_DELEGATED_CHILD_CONTEXT"
    ) {
      env[k] = v;
    }
  }
  env["HERMES_KANBAN_HOME"] = kanbanHome;
  env["ASK_KANBAN_HOME"] = kanbanHome;
  env["ASK_INTAKE_STATE"] = intakeStateDir;
  return env;
}

type BoardDbProbeResult =
  | { readonly ok: true; readonly dbPath: string | null }
  | { readonly ok: false; readonly error: string };

function probeBoardDbPath(kanbanHome: string, board: string): BoardDbProbeResult {
  const homeProbe = probePath(kanbanHome);
  if (homeProbe.kind === "missing") return { ok: true, dbPath: null };
  if (homeProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(kanbanHome, "directory", homeProbe) };
  }
  if (!board || board === "default") {
    const dbPath = NodePath.join(kanbanHome, "kanban.db");
    const dbProbe = probePath(dbPath);
    if (dbProbe.kind === "missing") return { ok: true, dbPath: null };
    if (dbProbe.kind === "file") return { ok: true, dbPath };
    return { ok: false, error: probeErrorMessage(dbPath, "file", dbProbe) };
  }
  const kanbanDir = NodePath.join(kanbanHome, "kanban");
  const kanbanProbe = probePath(kanbanDir);
  if (kanbanProbe.kind === "missing") return { ok: true, dbPath: null };
  if (kanbanProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(kanbanDir, "directory", kanbanProbe) };
  }
  const boardsDir = NodePath.join(kanbanDir, "boards");
  const boardsProbe = probePath(boardsDir);
  if (boardsProbe.kind === "missing") return { ok: true, dbPath: null };
  if (boardsProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(boardsDir, "directory", boardsProbe) };
  }
  const boardDir = NodePath.join(boardsDir, board);
  const boardProbe = probePath(boardDir);
  if (boardProbe.kind === "missing") return { ok: true, dbPath: null };
  if (boardProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(boardDir, "directory", boardProbe) };
  }
  const dbPath = NodePath.join(boardDir, "kanban.db");
  const dbProbe = probePath(dbPath);
  if (dbProbe.kind === "missing") return { ok: true, dbPath: null };
  if (dbProbe.kind === "file") return { ok: true, dbPath };
  return { ok: false, error: probeErrorMessage(dbPath, "file", dbProbe) };
}

interface BoardDbEntry {
  readonly board: string;
  readonly dbPath: string;
}

function listBoardDbsResult(kanbanHome: string): {
  readonly dbs: ReadonlyArray<BoardDbEntry>;
  readonly errors: ReadonlyArray<string>;
} {
  const dbs: Array<BoardDbEntry> = [];
  const errors: Array<string> = [];

  const homeProbe = probePath(kanbanHome);
  if (homeProbe.kind === "missing") return { dbs, errors };
  if (homeProbe.kind !== "directory") {
    errors.push(probeErrorMessage(kanbanHome, "directory", homeProbe));
    return { dbs, errors };
  }

  const defaultDb = NodePath.join(kanbanHome, "kanban.db");
  const defaultProbe = probePath(defaultDb);
  if (defaultProbe.kind === "file") {
    dbs.push({ board: "default", dbPath: defaultDb });
  } else if (defaultProbe.kind !== "missing") {
    errors.push(probeErrorMessage(defaultDb, "file", defaultProbe));
  }

  const kanbanDir = NodePath.join(kanbanHome, "kanban");
  const kanbanProbe = probePath(kanbanDir);
  if (kanbanProbe.kind === "missing") return { dbs, errors };
  if (kanbanProbe.kind !== "directory") {
    errors.push(probeErrorMessage(kanbanDir, "directory", kanbanProbe));
    return { dbs, errors };
  }

  const boardsDir = NodePath.join(kanbanDir, "boards");
  const boardsProbe = probePath(boardsDir);
  if (boardsProbe.kind === "missing") return { dbs, errors };
  if (boardsProbe.kind !== "directory") {
    errors.push(probeErrorMessage(boardsDir, "directory", boardsProbe));
    return { dbs, errors };
  }

  let entries: ReadonlyArray<NodeFS.Dirent>;
  try {
    entries = NodeFS.readdirSync(boardsDir, { withFileTypes: true });
  } catch (err) {
    errors.push(`${boardsDir}: ${String(err)}`);
    return { dbs, errors };
  }

  for (const entry of entries) {
    if (entry.name === "default" || entry.name.startsWith(".")) continue;
    const boardDir = NodePath.join(boardsDir, entry.name);
    const boardProbe = probePath(boardDir);
    if (boardProbe.kind === "missing") continue;
    if (boardProbe.kind !== "directory") {
      errors.push(probeErrorMessage(boardDir, "directory", boardProbe));
      continue;
    }
    const dbPath = NodePath.join(boardDir, "kanban.db");
    const dbProbe = probePath(dbPath);
    if (dbProbe.kind === "file") {
      dbs.push({ board: entry.name, dbPath });
    } else if (dbProbe.kind !== "missing") {
      errors.push(probeErrorMessage(dbPath, "file", dbProbe));
    }
  }
  return { dbs, errors };
}

function rowToCard(board: string, raw: Record<string, unknown>): HermesKanbanCardRow | null {
  const id = typeof raw["id"] === "string" ? raw["id"] : "";
  if (!id) return null;
  return {
    id,
    board,
    status: typeof raw["status"] === "string" ? raw["status"] : "unknown",
    assignee: typeof raw["assignee"] === "string" ? raw["assignee"] : null,
    idempotencyKey: typeof raw["idempotency_key"] === "string" ? raw["idempotency_key"] : null,
    workspacePath: typeof raw["workspace_path"] === "string" ? raw["workspace_path"] : null,
    branchName: typeof raw["branch_name"] === "string" ? raw["branch_name"] : null,
    title: typeof raw["title"] === "string" ? raw["title"] : "",
    body: typeof raw["body"] === "string" ? raw["body"] : "",
    createdAt: typeof raw["created_at"] === "number" ? raw["created_at"] : null,
    completedAt: typeof raw["completed_at"] === "number" ? raw["completed_at"] : null,
  };
}

function openReadOnlyDb(dbPath: string): NodeSqlite.DatabaseSync {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, timeout: 2500 });
  return db;
}

export type KanbanCardLookupResult =
  | { readonly ok: true; readonly card: HermesKanbanCardRow | null }
  | { readonly ok: false; readonly error: string };

export type KanbanCardsLookupResult =
  | { readonly ok: true; readonly cards: ReadonlyArray<HermesKanbanCardRow> }
  | { readonly ok: false; readonly error: string };

export type AskReviewReceiptLookupResult =
  | { readonly ok: true; readonly receipt: HermesAskReviewReceipt | null }
  | { readonly ok: false; readonly error: string };

export function readHermesKanbanCardByIdResult(
  kanbanHome: string,
  cardId: string,
  board?: string,
): KanbanCardLookupResult {
  if (board !== undefined && board !== "") {
    const probed = probeBoardDbPath(kanbanHome, board);
    if (!probed.ok) return { ok: false, error: probed.error };
    if (probed.dbPath === null) return { ok: true, card: null };
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = openReadOnlyDb(probed.dbPath);
      const row = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, created_at, completed_at FROM tasks WHERE id = ? LIMIT 1",
        )
        .get(cardId) as Record<string, unknown> | undefined;
      return { ok: true, card: row ? rowToCard(board, row) : null };
    } catch (err) {
      return { ok: false, error: String(err) };
    } finally {
      db?.close();
    }
  }
  const listing = listBoardDbsResult(kanbanHome);
  let readErr: string | null = listing.errors[0] ?? null;
  for (const { board: entryBoard, dbPath } of listing.dbs) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = openReadOnlyDb(dbPath);
      const row = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, created_at, completed_at FROM tasks WHERE id = ? LIMIT 1",
        )
        .get(cardId) as Record<string, unknown> | undefined;
      if (row) return { ok: true, card: rowToCard(entryBoard, row) };
    } catch (err) {
      readErr = String(err);
      continue;
    } finally {
      db?.close();
    }
  }
  return readErr !== null ? { ok: false, error: readErr } : { ok: true, card: null };
}

export function readHermesKanbanCardById(
  kanbanHome: string,
  cardId: string,
  board?: string,
): HermesKanbanCardRow | null {
  const res = readHermesKanbanCardByIdResult(kanbanHome, cardId, board);
  return res.ok ? res.card : null;
}

export function readHermesKanbanCardByKeyResult(
  kanbanHome: string,
  idempotencyKey: string,
): KanbanCardLookupResult {
  const listing = listBoardDbsResult(kanbanHome);
  let readErr: string | null = listing.errors[0] ?? null;
  for (const { board, dbPath } of listing.dbs) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = openReadOnlyDb(dbPath);
      const row = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, created_at, completed_at FROM tasks WHERE idempotency_key = ? AND status != 'archived' ORDER BY created_at DESC LIMIT 1",
        )
        .get(idempotencyKey) as Record<string, unknown> | undefined;
      if (row) return { ok: true, card: rowToCard(board, row) };
    } catch (err) {
      readErr = String(err);
      continue;
    } finally {
      db?.close();
    }
  }
  return readErr !== null ? { ok: false, error: readErr } : { ok: true, card: null };
}

export function readHermesKanbanCardsByPrefixResult(
  kanbanHome: string,
  keyPrefix: string,
): KanbanCardsLookupResult {
  const out: HermesKanbanCardRow[] = [];
  const listing = listBoardDbsResult(kanbanHome);
  let readErr: string | null = listing.errors[0] ?? null;
  for (const { board, dbPath } of listing.dbs) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = openReadOnlyDb(dbPath);
      const rows = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, created_at, completed_at FROM tasks WHERE idempotency_key LIKE ? ORDER BY created_at DESC",
        )
        .all(`${keyPrefix}%`) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        const card = rowToCard(board, raw);
        if (card) out.push(card);
      }
    } catch (err) {
      readErr = String(err);
      continue;
    } finally {
      db?.close();
    }
  }
  return readErr !== null ? { ok: false, error: readErr } : { ok: true, cards: out };
}

export function readHermesKanbanCardsByPrefix(
  kanbanHome: string,
  keyPrefix: string,
): ReadonlyArray<HermesKanbanCardRow> {
  const res = readHermesKanbanCardsByPrefixResult(kanbanHome, keyPrefix);
  return res.ok ? res.cards : [];
}

export function readHermesKanbanCommentsResult(
  kanbanHome: string,
  board: string,
  cardId: string,
):
  | { readonly ok: true; readonly comments: ReadonlyArray<HermesKanbanCommentRow> }
  | { readonly ok: false; readonly error: string } {
  const probed = probeBoardDbPath(kanbanHome, board);
  if (!probed.ok) return { ok: false, error: probed.error };
  if (probed.dbPath === null) return { ok: true, comments: [] };
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = openReadOnlyDb(probed.dbPath);
    const rows = db
      .prepare(
        "SELECT id, author, body, created_at FROM task_comments WHERE task_id = ? ORDER BY id ASC",
      )
      .all(cardId) as Array<Record<string, unknown>>;
    return {
      ok: true,
      comments: rows.map((row) => ({
        id: typeof row["id"] === "number" ? row["id"] : 0,
        author: typeof row["author"] === "string" ? row["author"] : "",
        body: typeof row["body"] === "string" ? row["body"] : "",
        createdAt: typeof row["created_at"] === "number" ? row["created_at"] : null,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    db?.close();
  }
}

export function readHermesKanbanComments(
  kanbanHome: string,
  board: string,
  cardId: string,
): ReadonlyArray<HermesKanbanCommentRow> {
  const res = readHermesKanbanCommentsResult(kanbanHome, board, cardId);
  return res.ok ? res.comments : [];
}

/**
 * Finds an open T3 ask card belonging to THIS thread (last 7 days) whose quoted words match `text`.
 * Scoped strictly to `assignee = t3` and `threadIdFromAskKey === threadId` so one thread can never
 * hijack another thread's card or a Hermes profile card.
 */
export function findOpenDuplicateAskCard(
  kanbanHome: string,
  threadId: string,
  text: string,
  nowSec: number,
): HermesKanbanCardRow | null {
  const fp = askFingerprint(text);
  if (!fp) return null;
  const since = nowSec - DUP_WINDOW_S;
  const prefix = kanbanIdempotencyKeyForThread(threadId);
  for (const { board, dbPath } of listBoardDbsResult(kanbanHome).dbs) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = openReadOnlyDb(dbPath);
      const rows = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, created_at, completed_at FROM tasks WHERE idempotency_key LIKE ? AND assignee = ? AND created_at >= ? AND status NOT IN ('done', 'archived') ORDER BY created_at DESC",
        )
        .all(`${prefix}%`, HERMES_KANBAN_T3_ASSIGNEE, since) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        const card = rowToCard(board, raw);
        if (!card || threadIdFromAskKey(card.idempotencyKey) !== threadId) continue;
        const quoteMatch = ASK_QUOTE_RE.exec(card.body);
        if (quoteMatch?.[1] && askFingerprint(quoteMatch[1]) === fp) {
          return card;
        }
      }
    } catch {
      continue;
    } finally {
      db?.close();
    }
  }
  return null;
}

function extractTrimmedStringField(rec: Record<string, unknown>, key: string): string | null {
  const val = rec[key];
  if (typeof val === "string" && val.trim() !== "") return val.trim();
  return null;
}

function extractReviewIdentityFields(rec: Record<string, unknown>): HermesReviewIdentityFields {
  return {
    submissionId: extractTrimmedStringField(rec, "submission_id"),
    runId: extractTrimmedStringField(rec, "run_id"),
    reviewRunId: extractTrimmedStringField(rec, "review_run_id"),
  };
}

const T3_ORIGIN_RUN_SUMMARY_RE = /\bT3 run\s+([^\s,;)]+)/;

function extractOriginRunIdFromPayload(rec: Record<string, unknown>): string | null {
  const direct =
    extractTrimmedStringField(rec, "t3_run_id") ?? extractTrimmedStringField(rec, "origin_run_id");
  if (direct !== null) return direct;
  const summary = extractTrimmedStringField(rec, "summary");
  if (summary === null) return null;
  const match = T3_ORIGIN_RUN_SUMMARY_RE.exec(summary);
  return match?.[1]?.trim() ? match[1].trim() : null;
}

/** Reads `review_requested` submission markers for a card in ascending event-ID order. */
export function readReviewRequestedEventsResult(
  kanbanHome: string,
  board: string,
  cardId: string,
):
  | { readonly ok: true; readonly events: ReadonlyArray<HermesReviewRequestedEvent> }
  | { readonly ok: false; readonly error: string } {
  const probed = probeBoardDbPath(kanbanHome, board);
  if (!probed.ok) return { ok: false, error: probed.error };
  if (probed.dbPath === null) return { ok: true, events: [] };
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = openReadOnlyDb(probed.dbPath);
    const rows = db
      .prepare(
        "SELECT id, payload, created_at FROM task_events WHERE task_id = ? AND kind = 'review_requested' ORDER BY id ASC",
      )
      .all(cardId) as Array<Record<string, unknown>>;
    const events: HermesReviewRequestedEvent[] = [];
    for (const row of rows) {
      const eventId = typeof row["id"] === "number" ? row["id"] : 0;
      const createdAt = typeof row["created_at"] === "number" ? row["created_at"] : 0;
      if (eventId <= 0) continue;
      let rec: Record<string, unknown> = {};
      if (typeof row["payload"] === "string" && row["payload"].trim() !== "") {
        try {
          const parsed: unknown = JSON.parse(row["payload"]);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            rec = parsed as Record<string, unknown>;
          }
        } catch {
          // Malformed optional payload does not invalidate the event boundary itself.
        }
      }
      events.push({
        eventId,
        createdAt,
        submissionId: extractTrimmedStringField(rec, "submission_id"),
        runId: extractTrimmedStringField(rec, "run_id"),
        originRunId: extractOriginRunIdFromPayload(rec),
      });
    }
    return { ok: true, events };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    db?.close();
  }
}

/** Reads the newest native Hermes `changes_requested` event (`sdlc-review` / `kanban_request_changes`). */
export function readLatestChangesRequestedEventResult(
  kanbanHome: string,
  board: string,
  cardId: string,
):
  | { readonly ok: true; readonly event: HermesChangesRequestedEvent | null }
  | { readonly ok: false; readonly error: string } {
  const probed = probeBoardDbPath(kanbanHome, board);
  if (!probed.ok) return { ok: false, error: probed.error };
  if (probed.dbPath === null) return { ok: true, event: null };
  let db: NodeSqlite.DatabaseSync | null = null;
  try {
    db = openReadOnlyDb(probed.dbPath);
    const row = db
      .prepare(
        "SELECT id, payload, created_at FROM task_events WHERE task_id = ? AND kind = 'changes_requested' ORDER BY id DESC LIMIT 1",
      )
      .get(cardId) as Record<string, unknown> | undefined;
    if (!row) return { ok: true, event: null };
    const eventId = typeof row["id"] === "number" ? row["id"] : 0;
    const createdAt = typeof row["created_at"] === "number" ? row["created_at"] : 0;
    const rawPayload = typeof row["payload"] === "string" ? row["payload"] : "{}";
    const parsed: unknown = JSON.parse(rawPayload);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: true, event: null };
    }
    const rec = parsed as Record<string, unknown>;
    const reason = typeof rec["reason"] === "string" ? rec["reason"].trim() : "";
    if (!reason || eventId <= 0) return { ok: true, event: null };
    const identity = extractReviewIdentityFields(rec);
    return {
      ok: true,
      event: {
        eventId,
        card: cardId,
        board,
        reviewer: typeof rec["reviewer"] === "string" && rec["reviewer"] ? rec["reviewer"] : "matt",
        implementer: typeof rec["implementer"] === "string" ? rec["implementer"] : null,
        reason,
        createdAt,
        ...identity,
      },
    };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    db?.close();
  }
}

export function readLatestChangesRequestedEvent(
  kanbanHome: string,
  board: string,
  cardId: string,
): HermesChangesRequestedEvent | null {
  const res = readLatestChangesRequestedEventResult(kanbanHome, board, cardId);
  return res.ok ? res.event : null;
}

export function readAskReviewReceiptResult(
  intakeStateDir: string,
  cardId: string,
): AskReviewReceiptLookupResult {
  const intakeProbe = probePath(intakeStateDir);
  if (intakeProbe.kind === "missing") return { ok: true, receipt: null };
  if (intakeProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(intakeStateDir, "directory", intakeProbe) };
  }
  const reviewsDir = NodePath.join(intakeStateDir, "reviews");
  const reviewsProbe = probePath(reviewsDir);
  if (reviewsProbe.kind === "missing") return { ok: true, receipt: null };
  if (reviewsProbe.kind !== "directory") {
    return { ok: false, error: probeErrorMessage(reviewsDir, "directory", reviewsProbe) };
  }
  const receiptPath = NodePath.join(reviewsDir, `${cardId}.json`);
  const receiptProbe = probePath(receiptPath);
  if (receiptProbe.kind === "missing") return { ok: true, receipt: null };
  if (receiptProbe.kind !== "file") {
    return { ok: false, error: probeErrorMessage(receiptPath, "file", receiptProbe) };
  }
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(receiptPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: true, receipt: null };
    }
    const rec = parsed as Record<string, unknown>;
    const verdict = rec["verdict"];
    if (verdict !== "pass" && verdict !== "fail") return { ok: true, receipt: null };
    const card = typeof rec["card"] === "string" ? rec["card"].trim() : "";
    const board =
      typeof rec["board"] === "string" && rec["board"].trim() !== ""
        ? rec["board"].trim()
        : "default";
    const reviewer =
      typeof rec["reviewer"] === "string" && rec["reviewer"].trim() !== ""
        ? rec["reviewer"].trim()
        : "matt";
    const owner = typeof rec["owner"] === "string" ? rec["owner"] : null;
    const at = typeof rec["at"] === "number" ? rec["at"] : 0;
    const bodySha = typeof rec["body_sha"] === "string" ? rec["body_sha"] : "";
    const problems = Array.isArray(rec["problems"])
      ? rec["problems"].filter(
          (item): item is string => typeof item === "string" && item.trim() !== "",
        )
      : [];
    if (!card) return { ok: true, receipt: null };
    const identity = extractReviewIdentityFields(rec);
    return {
      ok: true,
      receipt: {
        card,
        board,
        verdict,
        reviewer,
        owner,
        at,
        body_sha: bodySha,
        problems,
        ...identity,
      },
    };
  } catch (err) {
    return { ok: false, error: `${receiptPath}: ${String(err)}` };
  }
}

export function readAskReviewReceipt(
  intakeStateDir: string,
  cardId: string,
): HermesAskReviewReceipt | null {
  const res = readAskReviewReceiptResult(intakeStateDir, cardId);
  return res.ok ? res.receipt : null;
}

export function appendAskIntakeJournalRow(
  intakeStateDir: string,
  row: Record<string, unknown>,
  nowSec: number,
): void {
  try {
    if (!NodeFS.existsSync(intakeStateDir)) {
      NodeFS.mkdirSync(intakeStateDir, { recursive: true });
    }
    const journalPath = NodePath.join(intakeStateDir, "journal.jsonl");
    const line = `${JSON.stringify({ ...row, ts: row["ts"] ?? nowSec, at: nowSec })}\n`;
    NodeFS.appendFileSync(journalPath, line, "utf8");
  } catch {
    // Journal append is observational; never break a T3 turn over it.
  }
}
