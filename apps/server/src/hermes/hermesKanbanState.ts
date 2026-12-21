// @effect-diagnostics nodeBuiltinImport:off
/**
 * Ask-contract builders, B3 shallow-exit detector, and read-only Hermes Kanban / receipt readers.
 * Cards use `ask:t3:<threadId>` and `--assignee t3` (outside Hermes `dispatch_profiles`).
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { resolveHermesHome } from "./hermesCronState.ts";

export const HERMES_KANBAN_T3_ASSIGNEE = "t3";
export const ASK_KEY_PREFIX = "ask:";
export const ASK_CONTRACT_FENCE = "ask-contract";
const ASK_CONTRACT_VERSION = 1;
export const ASK_REPEAT_AFTER_MS = 120_000;
export const MAX_REVIEW_BOUNCES_PER_CARD = 2;

type HermesAskMessageKind =
  | "ask"
  | "followup"
  | "question"
  | "chat"
  | "relay"
  | "drop"
  | "context";

interface HermesAskClause {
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

interface HermesKanbanCardRow {
  readonly id: string;
  readonly board: string;
  readonly status: string;
  readonly assignee: string | null;
  readonly idempotencyKey: string | null;
  readonly workspacePath: string | null;
  readonly branchName: string | null;
  readonly title: string;
  readonly createdAt: number | null;
  readonly completedAt: number | null;
}

export interface HermesAskReviewReceipt {
  readonly card: string;
  readonly board: string;
  readonly verdict: "pass" | "fail";
  readonly reviewer: string;
  readonly owner: string | null;
  readonly at: number;
  readonly body_sha: string;
  readonly problems: ReadonlyArray<string>;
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

const RELAY_RE =
  /^\s*(?:[\u2714\u2705\u23f8\u2716\u274c\u26a0\u{1F534}\u{1F7E2}]\ufe0f?\s*\[|\[(?:SYSTEM|system|cron|kanban|Hermes Kanban|ASYNC DELEGATION|IMPORTANT:|Background process|Note:|Delegat)|<(?:system|task-notification)|Kanban t_[0-9a-f]{8} (?:done|blocked)|Message from \u{1F916}|(?:You are the )?[\w-]+ meta-orchestrator,? tick\b)/u;

const CHAT_RE =
  /^(?:ok(?:ay)?|k|kk|ya|yah|yea|yeah|yes|yep|yup|no|nope|nah|thanks|thank you|thx|ty|lol|lmao|nice|cool|great|perfect|sure|hm+|hmm+|wow|gm|gn|done|go|good|bet|word|fine|ack|right|ready|ok ready)[\s!.?]*$/i;

const FOLLOW_LEAD_RE =
  /^(?:(?:ok(?:ay)?\s+)?(?:lmk|let me know|keep me posted|ping me)\b|no[,.!\s]|nope|actually|instead|also\b|and\b|plus\b|oh and|btw|wait|but\b|ok(?:ay)?\s*&|\d+\s*(?:go|yes|ok)\b|(?:option|go with)\s*\d|yes[,.!\s]|ya[,.!\s]|yeah[,.!\s])/i;

const ASK_PHRASE_RE =
  /\b(?:can|could|would|will) (?:you|u|we|ya)\b|\bplease\b|\bpls\b|\bplz\b|\bi (?:want|need|would like|wanna)\b|\bwe (?:need|should|must|have to)\b|\byou (?:should|need to|must|have to)\b|\bu (?:should|need to)\b|\blet'?s\b|\bmake sure\b|\bgo ahead\b|\bdon'?t\b|\bdo not\b|\bnever\b|\balways\b|\basap\b|\bmake it\b|\bi'?d like\b|\bhave (?:it|them|the \w+|\w+ bot)\b/i;

const VERBS =
  "add|analy[sz]e|archive|ask|audit|build|change|check|clean(?:up)?|close|commit|configure|continue|create|debug|delete|deploy|disable|do|draft|drop|enable|find|finish|fix|get|give|have|implement|install|kill|look|make|merge|migrate|move|open|plan|post|prove|publish|pull|push|put|reduce|refactor|remove|rename|research|restart|restore|resume|review|route|run|sanity|schedule|send|set|setup|ship|show|start|stop|summari[sz]e|switch|test|track|try|turn|undo|update|upgrade|use|verify|wire|write|go|keep|bring|cut|tell|surface|organi[sz]e|ensure|figure|investigate|measure|compare|apply|rebuild|re-?run|retry|hook";

const IMPERATIVE_RE = new RegExp(
  `^(?:(?:ok(?:ay)?|cool|yo|hey|so|now|then|first|also|and|but|ya|yeah|yes|no|pls|please|bruh|bro|dude|lol|lmao|ugh|just|quick|quickly)[\\s,&!.]+)*(?:${VERBS})\\b`,
  "i",
);

const CLAUSE_VERB_RE = new RegExp(`(?:^|[.!?;\n]\\s*)(?:${VERBS})\\b`, "i");

const QUESTION_RE =
  /^(?:(?:ok(?:ay)?|cool|yo|hey|so|and|but|ya|yeah)[\s,&!.]+)*(?:what|why|how|when|where|who|which|is|are|was|were|did|does|do|has|have|had|whats|what's|hows|wheres|isnt|isn't|any)\b/i;

const QUICK_Q_RE = /^\s*(?:(?:ok(?:ay)?|so|yo|hey)[\s,]+)?(?:quick|one|small|a)?\s*question\b/i;

const URGENT_RE =
  /(?:^|\s)#1\b|\basap\b|\burgent\b|\bimmediately\b|\bright now\b|\bnow\b(?!\s+(?:that|is|are|i))/i;

const DROP_RE =
  /\b(?:drop|kill|cancel|abandon|forget)\s+(?:it|that|this|the ask|(t_[0-9a-f]{8}))\b/i;

const CORRECTION_RE = /^\w+\*+$/;

const PREAMBLE_RE = /^\s*(?:STANDING RULE FROM KEVIN|Kevin's standing rule)/i;

const CLAUSE_SPLIT_RE =
  /(?<=[.!?])\s+|\n+|;\s*|\s+&\s*|(?<=\w)&(?=\w)|,?\s+and then\s+|,?\s+also\s+|,\s+and\s+|\s+(?:but|plus)\s+(?=\w)|\s+then\s+(?=[a-z]+\b)/gi;

const EXPLICIT_CHANGE_ACTION_RE =
  /\b(?:fix|build|implement|add|change|edit|patch|update|remove|delete|wire|create|merge|push|commit|deploy|refactor|migrate|install|enable|disable|set ?up|hook|make|write|port|replace|upgrade|clean ?up|strip|cut|ship|revert|restore|configure|switch)\b/i;

const PERMISSION_DEFLECTION_RE =
  /\b(?:want me to|should i|would you like me to|let me know if you want|say go\b|ready for me to|shall i|if you'd like,? i can|would you prefer i)\b/i;

const NON_EDIT_MUTATION_CMD_RE =
  /\b(?:git\s+(?:commit|push|merge|rebase|cherry-pick|checkout|branch|worktree|tag|reset)|gh\s+(?:pr|issue|release)\s+(?:create|merge|close|edit|comment|review)|hermes\s+kanban|launchctl|pc\s+deploy|pnpm|npm|bun|cargo|pytest|vitest|vp\s+test|ask_review\.py)\b/i;

const PASTED_DOC_CHARS = 1500;
const FOLLOWUP_NEW_ASK_WORDS = 6;
const DUP_MIN_CHARS = 30;
const TERMINAL_CARD_STATUSES = new Set(["done", "archived"]);

export function sha256Hex(text: string): string {
  return NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");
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
  const suffix = sanitizeKanbanKeyPart(cycleId).replace(/~/g, "_").slice(0, 12);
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

export function classifyHumanMessage(text: string): {
  readonly kind: HermesAskMessageKind;
  readonly why: string;
} {
  const t = text.trim();
  if (!t) return { kind: "chat", why: "empty" };
  if (t.startsWith("/")) return { kind: "chat", why: "slash command" };
  if (RELAY_RE.test(t)) return { kind: "relay", why: "system or bot relay" };
  const dropMatch = DROP_RE.exec(t);
  if (dropMatch && t.length < 200) {
    return { kind: "drop", why: `drop phrase "${dropMatch[0]}"` };
  }
  if (CORRECTION_RE.test(t)) return { kind: "chat", why: "correction" };
  if (CHAT_RE.test(t)) return { kind: "chat", why: "acknowledgement" };
  if (t.length > PASTED_DOC_CHARS && (t.startsWith("#") || t.split("\n").length > 16)) {
    return { kind: "context", why: "pasted document" };
  }
  const lead = FOLLOW_LEAD_RE.exec(t);
  const words = t.match(/[\w'#]+/g) ?? [];
  const asks = ASK_PHRASE_RE.test(t) || IMPERATIVE_RE.test(t) || CLAUSE_VERB_RE.test(t);
  if (QUICK_Q_RE.test(t) && !ASK_PHRASE_RE.test(t)) {
    return { kind: "question", why: 'leading "quick question", no request phrase' };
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

/** Verbatim spans matching `ask_core.clauses(text)`: `text.slice(start, end) === quote` always. */
export function extractAskClauses(
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number; readonly quote: string }> {
  const out: Array<{ start: number; end: number; quote: string }> = [];
  const matches = [...text.matchAll(CLAUSE_SPLIT_RE)];
  let pos = 0;

  for (let i = 0; i <= matches.length; i += 1) {
    const match = matches[i];
    const end = match?.index ?? text.length;
    const seg = text.slice(pos, end);
    const lstrip = seg.length - seg.trimStart().length;
    const span = seg.trim();
    const wordCount = (span.match(/\w+/g) ?? []).length;

    if (/\w/.test(span) && wordCount >= 2) {
      const start = pos + lstrip;
      out.push({ start, end: start + span.length, quote: span });
    } else if (span && out.length > 0) {
      const prev = out[out.length - 1]!;
      const nextEnd = pos + lstrip + span.length;
      out[out.length - 1] = {
        start: prev.start,
        end: nextEnd,
        quote: text.slice(prev.start, nextEnd),
      };
    }

    pos = match ? (match.index ?? 0) + match[0].length : text.length;
  }

  if (out.length === 0 && text.trim()) {
    const start = text.length - text.trimStart().length;
    const trimmed = text.trim();
    out.push({ start, end: start + trimmed.length, quote: trimmed });
  }
  return out;
}

export function defaultDoneCheckForItem(cardId: string, n: number): string {
  return `kanban-ro ${cardId} --comments | grep -Eq 'ITEM ${n} DONE: .*(t_[0-9a-f]{8}|[0-9a-f]{7,40}|https?://|/)'`;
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
    "## Contract (one item per clause; each quotes its span of the words above)",
    "",
    ...contract.items.map(
      (item) => `${item.n}. "${item.quote}" -> done-check: ${item.done_check ?? "NOT SET"}`,
    ),
    "",
    "## Rules (enforced by plugins/ask-intake, not by goodwill)",
    "- Work cards are PARENTS of this card: `hermes kanban --board <b> link <work-card> <this-card>`.",
    "- Every item starts with a default done-check (a comment `ITEM <n> DONE: <evidence>` citing a card, sha, URL or path). Replace it with a sharper one: `python3 tools/ask_review.py set-check <this-card> <n> \"<shell command>\"`.",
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
  const lines = quote
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const body = lines.filter((line) => !PREAMBLE_RE.test(line));
  const one = (body.length > 0 ? body : lines).join(" ").replace(/\s+/g, " ").trim();
  const clipped = one.length <= 90 ? one : `${one.slice(0, 89)}\u2026`;
  return `ask: ${clipped || "T3 request"}`;
}

export function priorityForAsk(quote: string): number {
  return URGENT_RE.test(quote) ? 9 : 5;
}

export function askFingerprint(text: string): string {
  const lines = text.split("\n").filter((line) => !PREAMBLE_RE.test(line));
  const fp = lines
    .join(" ")
    .toLowerCase()
    .replace(/\W+/g, " ")
    .trim();
  return fp.length >= DUP_MIN_CHARS ? fp : "";
}

/** True strictly for messages typed by a person on web/mobile, never agent/system/relay turns. */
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
    message.notification === undefined
  );
}

/**
 * 0ms deterministic B3 shallow-exit detector (benchmarked at 76.2% precision / 6.2% false-block
 * rate on 159 real T3 turns): fires when an explicit change/fix/build request completes with 0
 * edits and <=5 tool calls (without a successful non-edit mutation command, unless the assistant
 * paused to ask permission).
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
  const trimmed = input.userText.trim();
  const classification = classifyHumanMessage(trimmed);
  if (classification.kind !== "ask") {
    return { triggered: false, reason: `not an ask (${classification.kind})` };
  }
  if (!EXPLICIT_CHANGE_ACTION_RE.test(trimmed)) {
    return { triggered: false, reason: "no explicit change verb" };
  }
  if (trimmed.endsWith("?") && !ASK_PHRASE_RE.test(trimmed) && !IMPERATIVE_RE.test(trimmed)) {
    return { triggered: false, reason: "question without directive" };
  }

  let editCount = 0;
  let toolCount = 0;
  let hasSuccessfulMutationCmd = false;

  for (const item of input.turnItems) {
    if (item.type === "file_change") {
      editCount += 1;
      toolCount += 1;
    } else if (item.type === "checkpoint" && item.files.length > 0) {
      editCount += item.files.length;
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
      item.type === "dynamic_tool"
    ) {
      toolCount += 1;
    }
  }

  const permissionDeflection = PERMISSION_DEFLECTION_RE.test(input.assistantText);
  if (editCount > 0) {
    return { triggered: false, reason: `edited ${editCount} file(s)` };
  }
  if (toolCount > 5 && !permissionDeflection) {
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

export function hasLocalHermesKanbanStore(kanbanHome: string): boolean {
  return NodeFS.existsSync(NodePath.join(kanbanHome, "kanban.db"));
}

/** Drops Hermes worker-fence env markers so T3 never files a card "as" a Hermes worker run. */
export function sanitizeHermesKanbanEnv(
  baseEnv: NodeJS.ProcessEnv,
  kanbanHome: string,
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
      k !== "HERMES_KANBAN_RUN_ID"
    ) {
      env[k] = v;
    }
  }
  env["HERMES_KANBAN_HOME"] = kanbanHome;
  return env;
}

function listBoardDbs(kanbanHome: string): ReadonlyArray<{ readonly board: string; readonly dbPath: string }> {
  const dbs: Array<{ board: string; dbPath: string }> = [];
  const defaultDb = NodePath.join(kanbanHome, "kanban.db");
  if (NodeFS.existsSync(defaultDb)) {
    dbs.push({ board: "default", dbPath: defaultDb });
  }
  const boardsDir = NodePath.join(kanbanHome, "kanban", "boards");
  try {
    if (NodeFS.existsSync(boardsDir)) {
      for (const entry of NodeFS.readdirSync(boardsDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name === "default") continue;
        const dbPath = NodePath.join(boardsDir, entry.name, "kanban.db");
        if (NodeFS.existsSync(dbPath)) {
          dbs.push({ board: entry.name, dbPath });
        }
      }
    }
  } catch {
    // Missing or unreadable named boards directory is non-fatal.
  }
  return dbs;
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
    createdAt: typeof raw["created_at"] === "number" ? raw["created_at"] : null,
    completedAt: typeof raw["completed_at"] === "number" ? raw["completed_at"] : null,
  };
}

export function readHermesKanbanCardById(
  kanbanHome: string,
  cardId: string,
): HermesKanbanCardRow | null {
  for (const { board, dbPath } of listBoardDbs(kanbanHome)) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
      const row = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, created_at, completed_at FROM tasks WHERE id = ? LIMIT 1",
        )
        .get(cardId) as Record<string, unknown> | undefined;
      if (row) return rowToCard(board, row);
    } catch {
      continue;
    } finally {
      db?.close();
    }
  }
  return null;
}

export function readHermesKanbanCardsByPrefix(
  kanbanHome: string,
  keyPrefix: string,
): ReadonlyArray<HermesKanbanCardRow> {
  const out: HermesKanbanCardRow[] = [];
  for (const { board, dbPath } of listBoardDbs(kanbanHome)) {
    let db: NodeSqlite.DatabaseSync | null = null;
    try {
      db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          "SELECT id, status, assignee, idempotency_key, workspace_path, branch_name, title, created_at, completed_at FROM tasks WHERE idempotency_key LIKE ? ORDER BY created_at DESC",
        )
        .all(`${keyPrefix}%`) as Array<Record<string, unknown>>;
      for (const raw of rows) {
        const card = rowToCard(board, raw);
        if (card) out.push(card);
      }
    } catch {
      continue;
    } finally {
      db?.close();
    }
  }
  return out;
}

export function readAskReviewReceipt(
  intakeStateDir: string,
  cardId: string,
): HermesAskReviewReceipt | null {
  const receiptPath = NodePath.join(intakeStateDir, "reviews", `${cardId}.json`);
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(receiptPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    const verdict = rec["verdict"];
    if (verdict !== "pass" && verdict !== "fail") return null;
    const card = typeof rec["card"] === "string" ? rec["card"] : "";
    const board = typeof rec["board"] === "string" ? rec["board"] : "default";
    const reviewer = typeof rec["reviewer"] === "string" ? rec["reviewer"] : "matt";
    const owner = typeof rec["owner"] === "string" ? rec["owner"] : null;
    const at = typeof rec["at"] === "number" ? rec["at"] : 0;
    const bodySha = typeof rec["body_sha"] === "string" ? rec["body_sha"] : "";
    const problems = Array.isArray(rec["problems"])
      ? rec["problems"].filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : [];
    if (!card) return null;
    return { card, board, verdict, reviewer, owner, at, body_sha: bodySha, problems };
  } catch {
    return null;
  }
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
    const line = `${JSON.stringify({ ...row, at: nowSec })}\n`;
    NodeFS.appendFileSync(journalPath, line, "utf8");
  } catch {
    // Journal append is observational; never break a T3 turn over it.
  }
}
