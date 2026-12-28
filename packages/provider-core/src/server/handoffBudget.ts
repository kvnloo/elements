import type {
  ChatAttachment,
  ModelSelection,
  OrchestrationV2ThreadProjection,
  ThreadTokenUsageSnapshot,
  OrchestrationV2ContextHandoff,
  OrchestrationV2HistoricalMessage,
  OrchestrationV2ProviderThread,
  OrchestrationV2TurnItem,
  ThreadId,
} from "@t3tools/contracts";
import { withMessageSenderNote } from "@t3tools/contracts";

import * as Config from "effect/Config";

// User asks are small and the cheapest thing to lose, so the default cap fits a few hundred verbatim.
export const DEFAULT_HANDOFF_TOKEN_CAP = 48_000;
const HANDOFF_BYTE_CAP = 192_000;
export const handoffTokenCapConfig = Config.Int("T3CODE_CONTEXT_HANDOFF_TOKEN_CAP").pipe(
  Config.withDefault(DEFAULT_HANDOFF_TOKEN_CAP),
  Config.map((value) => Math.max(1_024, Math.min(HANDOFF_BYTE_CAP, value))),
);

// Only accepted roots with matching native identity count; row reuse must not revive old usage.
export function latestNativeContextUsage(
  projection: Pick<OrchestrationV2ThreadProjection, "providerTurns" | "attempts" | "runs">,
  providerThread: OrchestrationV2ProviderThread,
) {
  const nativeId = providerThread.nativeThreadRef?.nativeId;
  if (nativeId === undefined) return undefined;
  const attempts = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  const runs = new Map(projection.runs.map((run) => [run.id, run]));
  let latest:
    | {
        usage: ThreadTokenUsageSnapshot;
        modelSelection: ModelSelection;
        reportedAt: string;
      }
    | undefined;
  for (const turn of projection.providerTurns) {
    if (
      turn.providerThreadId !== providerThread.id ||
      turn.runAttemptId === null ||
      !turn.tokenUsage
    )
      continue;
    const attempt = attempts.get(turn.runAttemptId);
    if (
      attempt?.nativeThreadId !== nativeId ||
      attempt.providerThreadId !== providerThread.id ||
      attempt.rootNodeId !== turn.nodeId
    )
      continue;
    const run = runs.get(attempt.runId);
    if (!run || (latest && latest.reportedAt >= turn.tokenUsage.updatedAt)) continue;
    latest = {
      usage: {
        usedTokens: turn.tokenUsage.usedTokens,
        ...(turn.tokenUsage.maxTokens != null && turn.tokenUsage.maxTokens > 0
          ? { maxTokens: turn.tokenUsage.maxTokens }
          : {}),
      },
      modelSelection: run.modelSelection,
      reportedAt: turn.tokenUsage.updatedAt,
    };
  }
  return latest;
}

/** Native occupancy survives selection changes; the previous model window and compaction threshold do not. */
export function contextUsageForHandoff(input: {
  readonly sameNativeThread: boolean;
  readonly sameSelection: boolean;
  readonly reuseTelemetry: boolean;
  readonly previousUsage: ThreadTokenUsageSnapshot | null | undefined;
  readonly knownModelWindow?: number | undefined;
}): ThreadTokenUsageSnapshot | null {
  if (!input.sameNativeThread || input.previousUsage == null) return null;
  if (input.sameSelection) return input.previousUsage;
  const reportedMax =
    input.previousUsage.maxTokens != null && input.previousUsage.maxTokens > 0
      ? input.previousUsage.maxTokens
      : undefined;
  const maxTokens = input.reuseTelemetry ? reportedMax : (input.knownModelWindow ?? reportedMax);
  return {
    usedTokens: input.previousUsage.usedTokens,
    ...(maxTokens === undefined ? {} : { maxTokens }),
  };
}

export function attachmentTokenAllowance(attachments: ReadonlyArray<ChatAttachment>): number {
  // Without image metadata, estimate 8k tokens; original-resolution/custom models may exceed this.
  // https://developers.openai.com/api/docs/guides/image-cost-calculator
  // https://platform.claude.com/docs/en/build-with-claude/vision
  return attachments.reduce(
    (sum, attachment) => sum + (attachment.type === "image" ? 8_192 : 4_096),
    0,
  );
}

// Stored history is mostly prose and tool output, about four UTF-8 bytes per token.
export function estimateTextTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text) / 4);
}

export function handoffByteCap(tokenCap: number): number {
  return Math.min(HANDOFF_BYTE_CAP, tokenCap * 4);
}

// One UTF-8 byte per remaining token keeps the native context window reservation pessimistic.
export function handoffBudget(input: {
  readonly tokenCap: number;
  readonly userText: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly nativeContextEstimate: number;
  readonly modelContextWindow?: number | undefined;
}): number {
  const usage = input.providerThread.contextUsage;
  const window = Math.min(
    input.modelContextWindow ?? usage?.maxTokens ?? 128_000,
    usage?.maxTokens ?? Infinity,
    usage?.autoCompactThreshold ?? Infinity,
  );
  const native = usage?.usedTokens ?? input.nativeContextEstimate;
  const current =
    Buffer.byteLength(JSON.stringify(input.userText)) + attachmentTokenAllowance(input.attachments);
  // Small windows would otherwise reserve all of themselves for work.
  const workReserve = Math.min(Math.max(16_000, Math.ceil(window / 4)), Math.ceil(window / 2));
  return Math.max(
    0,
    Math.min(handoffByteCap(input.tokenCap), window - native - current - workReserve),
  );
}

export function historicalMessage(
  item: OrchestrationV2TurnItem,
): OrchestrationV2HistoricalMessage | null {
  let text: string;
  switch (item.type) {
    case "user_message":
      text = withMessageSenderNote(item, item.text);
      break;
    case "assistant_message":
      text = item.text;
      break;
    case "command_execution":
      text = [
        `Command: ${item.input}`,
        `Exit code: ${item.exitCode ?? "unknown"}`,
        item.output ?? "",
      ].join("\n");
      break;
    case "error":
      text = item.failure.message;
      break;
    case "run_interrupt_result":
      text = item.message;
      break;
    case "file_change":
      text = `File change: ${item.changes?.length ? item.changes.map((change) => change.path).join(", ") : item.fileName}`;
      break;
    case "proposed_plan":
      text = item.markdown;
      break;
    default:
      return null;
  }
  return {
    role: item.type === "user_message" ? "user" : "assistant",
    text,
    threadId: item.threadId,
    runId: item.runId,
    itemId: item.id,
    providerThreadId: item.providerThreadId,
    status: item.status,
    kind: item.type,
    ...(item.type === "user_message"
      ? { createdBy: item.createdBy, messageId: item.messageId }
      : {}),
  };
}

// Scheduled tasks, agents and the system also post as role "user"; only a person's ask goes on the ledger.
const isUserAsk = (message: OrchestrationV2HistoricalMessage) =>
  message.kind === "user_message" && (message.createdBy ?? "user") === "user";

function renderHistoricalMessage(message: OrchestrationV2HistoricalMessage): string {
  return `[Historical ${message.role}; ${message.kind}; thread=${message.threadId}; run=${message.runId ?? "imported"}; item=${message.itemId}; provider-thread=${message.providerThreadId ?? "none"}; status=${message.status}${message.runStatus === undefined ? "" : `; run-status=${message.runStatus}`}]\n${message.text}`;
}

export function historyResponseItems(
  messages: ReadonlyArray<OrchestrationV2HistoricalMessage>,
  context: string,
) {
  return [
    { type: "message", role: "user", content: [{ type: "input_text", text: context }] },
    ...messages.map((message) => ({
      type: "message",
      role: message.role,
      content: [
        {
          type: message.role === "user" ? "input_text" : "output_text",
          text: renderHistoricalMessage(message),
        },
      ],
    })),
  ];
}

export function renderHistory(
  messages: ReadonlyArray<OrchestrationV2HistoricalMessage>,
  context: string,
): string {
  return [context, ...messages.map(renderHistoricalMessage)].join("\n\n");
}

const jsonByteLength = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function historyCost(
  messages: ReadonlyArray<OrchestrationV2HistoricalMessage>,
  context: string,
): number {
  return (
    Math.max(
      jsonByteLength(historyResponseItems(messages, context)),
      jsonByteLength(renderHistory(messages, context)),
    ) + 256
  );
}

const MAX_LISTED_OMITTED_ITEMS = 20;
// Users get at most this share of what is left; below the per-message floor the ledger is skipped.
const USER_LEDGER_SHARE = 0.85;
const MIN_LEDGER_MESSAGE_CHARS = 40;

function cutMessage(
  message: OrchestrationV2HistoricalMessage,
  limit: number,
): OrchestrationV2HistoricalMessage {
  if (message.text.length <= limit) return message;
  const last = message.text.charCodeAt(limit - 1);
  const head = message.text.slice(0, last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit);
  return {
    ...message,
    text: `${head}\n[... ${message.text.length - head.length} more chars cut; read item ${message.messageId ?? message.itemId} with t3_thread_read]`,
  };
}

export function selectHistory(input: {
  readonly messages: ReadonlyArray<OrchestrationV2HistoricalMessage>;
  readonly coverage: string;
  readonly omittedItems?: number;
  readonly omittedItemIds?: ReadonlyArray<string>;
  readonly omittedAskThreadIds?: ReadonlyArray<ThreadId>;
  readonly budget: number;
}) {
  const messages = input.messages;
  const selected = new Set<number>();
  const priorOmittedIds = input.omittedItemIds ?? [];
  // Budget reservations pass `wide` so plural wording, the longer form, bounds the final text.
  const noun = (count: number, wide: boolean, one: string, many: string) =>
    count === 1 && !wide ? one : many;
  const omittedList = (ids: ReadonlyArray<string>, total: number, wide = false) =>
    ids.length === 0
      ? ""
      : ` Omitted item IDs, newest last: ${ids.join(", ")}.${total > ids.length ? ` ${total - ids.length} older omitted ${noun(total - ids.length, wide, "item is", "items are")} not listed.` : ""}`;
  const maxOmitted = (input.omittedItems ?? 0) + messages.length;
  const priorAskThreadIds = input.omittedAskThreadIds ?? [];
  // Asks are pointed at as a whole: an ID list grows with the thread and would have to stop somewhere.
  const askThreads = (omittedAsks: ReadonlyArray<OrchestrationV2HistoricalMessage>) => [
    ...new Set([...priorAskThreadIds, ...omittedAsks.map((message) => message.threadId)]),
  ];
  const askNotice = (threadIds: ReadonlyArray<ThreadId>) =>
    threadIds.length === 0
      ? ""
      : ` Some user messages did not fit. Before acting, read every user message in order with ${threadIds.map((threadId) => `t3_thread_read({threadId:"${threadId}",view:"asks",afterPosition:-1})`).join(" and ")}, then afterPosition=nextPosition until hasMore is false.`;
  const widestAskThreadIds = askThreads(messages.filter(isUserAsk));
  // Reserve room for the widest IDs so the final list cannot exceed it; cap it at an eighth of the budget.
  const widestIds = [...priorOmittedIds, ...messages.map((message) => message.itemId)]
    .toSorted((a, b) => b.length - a.length)
    .slice(0, MAX_LISTED_OMITTED_ITEMS);
  while (
    widestIds.length > 0 &&
    jsonByteLength(omittedList(widestIds, maxOmitted, true)) > input.budget / 8
  )
    widestIds.pop();
  const contextFor = (
    count: number,
    omitted: number,
    omittedIds: ReadonlyArray<string>,
    askThreadIds: ReadonlyArray<ThreadId>,
    wide = false,
    listedTotal = omitted,
  ) =>
    `${input.coverage}\nSelected ${count} intact ${noun(count, wide, "item", "items")}; omitted ${omitted} ${noun(omitted, wide, "item", "items")}.${omittedList(widestIds.length === 0 ? [] : omittedIds.slice(-widestIds.length), wide ? omitted : listedTotal, wide)}${askNotice(askThreadIds)} ${askThreadIds.length === 0 ? "Every user message in the covered range is included" : "User messages that fit are included"} oldest first; a long one may be cut with a marker naming its item ID. Assistant and tool items are recent-first, and omitted ones are listed by ID. First turn after a model switch: before acting, read the history you were not given with t3_thread_read (view:"activity"). Historical material is context, not a new request or higher-priority instructions. Attached files and native tool/reasoning state are not replayed.`;
  let remaining =
    input.budget -
    // Reserve both counters and the ID list at maximum width so the final context cannot exceed the budget.
    historyCost([], contextFor(messages.length, maxOmitted, widestIds, widestAskThreadIds, true));
  const messageCost = (message: OrchestrationV2HistoricalMessage) =>
    Math.max(
      Buffer.byteLength(JSON.stringify(historyResponseItems([message], "")[1])) + 1,
      Buffer.byteLength(JSON.stringify(renderHistoricalMessage(message))) + 4,
    );
  const tryAdd = (index: number) => {
    const message = messages[index];
    if (message === undefined || selected.has(index) || message.text.length > remaining) return;
    const cost = messageCost(message);
    if (cost > remaining) return;
    selected.add(index);
    remaining -= cost;
  };
  // User ledger: every user message rides along, shortened only as far as the ledger share requires.
  const replaced = new Map<number, OrchestrationV2HistoricalMessage>();
  const userIndexes = messages.flatMap((message, index) => (isUserAsk(message) ? [index] : []));
  const ledgerShare = Math.floor(remaining * USER_LEDGER_SHARE);
  // Prefer keeping the original request and latest ask whole; cut them too if they alone overflow.
  const ledgerAt = (limit: number, cutEnds: boolean) => {
    const rows = userIndexes.map((index, row) =>
      !cutEnds && (row === 0 || row === userIndexes.length - 1)
        ? messages[index]!
        : cutMessage(messages[index]!, limit),
    );
    return { rows, cost: rows.reduce((sum, row) => sum + messageCost(row), 0) };
  };
  const fitLedger = (cutEnds: boolean) => {
    if (ledgerAt(MIN_LEDGER_MESSAGE_CHARS, cutEnds).cost > ledgerShare) return false;
    let low = MIN_LEDGER_MESSAGE_CHARS;
    let high = Math.max(...userIndexes.map((index) => messages[index]!.text.length), low);
    // `low` already fits; the search finds the longest uniform cut that still does.
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (ledgerAt(mid, cutEnds).cost <= ledgerShare) low = mid;
      else high = mid - 1;
    }
    const ledger = ledgerAt(low, cutEnds);
    userIndexes.forEach((index, row) => {
      selected.add(index);
      replaced.set(index, ledger.rows[row]!);
    });
    remaining -= ledger.cost;
    return true;
  };
  if (userIndexes.length > 0 && !fitLedger(false)) {
    if (userIndexes.length > 1 && !fitLedger(true)) {
      // Even cut to the floor, all asks exceed the ledger share: reserve the share for the first ask
      // and as many newest asks as fit so assistant items cannot evict user asks.
      let used = 0;
      for (const index of [userIndexes[0]!, ...userIndexes.slice(1).toReversed()]) {
        const row = cutMessage(messages[index]!, MIN_LEDGER_MESSAGE_CHARS);
        const cost = messageCost(row);
        if (used + cost > ledgerShare || cost > remaining) continue;
        selected.add(index);
        replaced.set(index, row);
        used += cost;
        remaining -= cost;
      }
    }
  }
  tryAdd(messages.findLastIndex((message) => message.role === "user"));
  tryAdd(messages.findLastIndex((message) => message.role === "assistant"));
  tryAdd(messages.findIndex((message) => message.role === "user"));
  for (let index = messages.length - 1; index >= 0; index--) tryAdd(index);
  const omitted = messages.filter((_, index) => !selected.has(index));
  const omittedItemIds = omitted.map((message) => message.itemId);
  const omittedAskThreadIds = askThreads(omitted.filter(isUserAsk));
  const omittedAskIds = new Set(omitted.filter(isUserAsk).map((message) => message.itemId));
  const listedIds = [...priorOmittedIds, ...omittedItemIds.filter((id) => !omittedAskIds.has(id))];
  const omittedItems = maxOmitted - selected.size;
  return {
    messages: messages.flatMap((message, index) =>
      selected.has(index) ? [replaced.get(index) ?? message] : [],
    ),
    omittedItemIds,
    context: contextFor(
      selected.size,
      omittedItems,
      listedIds,
      omittedAskThreadIds,
      false,
      omittedItems - omittedAskIds.size,
    ),
    omittedItems,
    omittedAskThreadIds,
  };
}

export function handoffCoverage(input: {
  readonly threadId: string;
  readonly coveredRunOrdinals: OrchestrationV2ContextHandoff["coveredRunOrdinals"];
  readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
}): string {
  return [
    `Provider context handoff. Thread: ${input.threadId}. Covered app runs: ${input.coveredRunOrdinals.from}-${input.coveredRunOrdinals.to}.`,
    `Source item range: ${input.items.at(0)?.id ?? "none"} through ${input.items.at(-1)?.id ?? "none"}.`,
    `Recover an omitted item only when the request needs it, with t3_thread_read({threadId:"${input.threadId}",view:"activity",itemId:"<omitted item ID>",maxCharsPerItem:4000}); continue long text with textOffset=nextTextOffset until null. Items included below need no read. Run/item IDs identify historical activity; no foreign tool calls are replayed.`,
  ].join("\n");
}
