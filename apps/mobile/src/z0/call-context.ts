import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";

const MAX_RECENT_MESSAGES = 8;
const MAX_MESSAGE_CHARS = 450;
const MAX_PAYLOAD_JSON_CHARS = 6000;

export interface Z0CallRecentMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface Z0CallThreadContext {
  readonly screen: "thread" | "draft-thread";
  readonly threadId?: string;
  readonly title?: string;
  readonly environmentId?: string;
  readonly project?: string;
  readonly cwd?: string;
  readonly branch?: string;
  readonly recentMessages?: ReadonlyArray<Z0CallRecentMessage>;
}

function compactText(raw: string, maxChars: number): string {
  const normalized = raw.trim().replace(/\s+/g, " ");
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function extractCallContext(input: {
  readonly thread?: {
    readonly id?: string;
    readonly title?: string;
    readonly environmentId?: string;
    readonly branch?: string | null;
  } | null;
  readonly projectTitle?: string | null;
  readonly cwd?: string | null;
  readonly branch?: string | null;
  readonly feed?: ReadonlyArray<ThreadFeedEntry>;
  readonly messages?: ReadonlyArray<{ readonly role: string; readonly text: string }>;
  readonly draft?: boolean;
}): Z0CallThreadContext | undefined {
  if (!input.thread) return undefined;
  const extracted: Z0CallRecentMessage[] = [];
  if (input.feed) {
    for (let i = input.feed.length - 1; i >= 0 && extracted.length < MAX_RECENT_MESSAGES; i -= 1) {
      const entry = input.feed[i];
      if (!entry) continue;
      if (entry.type === "message") {
        const text = compactText(entry.message.text, MAX_MESSAGE_CHARS);
        if (!text) continue;
        const role = entry.message.role === "user" ? "user" : "assistant";
        extracted.push({ role, text });
      } else if (entry.type === "sent-message") {
        const text = compactText(entry.text, MAX_MESSAGE_CHARS);
        if (!text) continue;
        extracted.push({ role: "user", text });
      }
    }
    extracted.reverse();
  } else if (input.messages) {
    for (
      let i = input.messages.length - 1;
      i >= 0 && extracted.length < MAX_RECENT_MESSAGES;
      i -= 1
    ) {
      const message = input.messages[i];
      if (!message) continue;
      if (message.role !== "user" && message.role !== "assistant") continue;
      const text = compactText(message.text, MAX_MESSAGE_CHARS);
      if (!text) continue;
      extracted.push({ role: message.role, text });
    }
    extracted.reverse();
  }
  const branch = input.branch ?? input.thread.branch ?? undefined;
  return {
    screen: input.draft ? "draft-thread" : "thread",
    ...(input.thread.id ? { threadId: input.thread.id } : {}),
    ...(input.thread.title ? { title: compactText(input.thread.title, 160) } : {}),
    ...(input.thread.environmentId ? { environmentId: input.thread.environmentId } : {}),
    ...(input.projectTitle ? { project: compactText(input.projectTitle, 120) } : {}),
    ...(input.cwd ? { cwd: compactText(input.cwd, 240) } : {}),
    ...(branch ? { branch: compactText(branch, 120) } : {}),
    ...(extracted.length > 0 ? { recentMessages: extracted } : {}),
  };
}

export function buildCallContextPayload(
  ctx?: Z0CallThreadContext,
): Record<string, unknown> | undefined {
  if (!ctx) return undefined;
  let messages = ctx.recentMessages ? [...ctx.recentMessages] : [];
  const makePayload = (
    msgs: ReadonlyArray<Z0CallRecentMessage>,
    title?: string,
  ): Record<string, unknown> => ({
    screen: ctx.screen,
    ...(ctx.threadId ? { thread_id: ctx.threadId } : {}),
    ...(title ? { thread_title: title } : {}),
    ...(ctx.environmentId ? { environment_id: ctx.environmentId } : {}),
    ...(ctx.project ? { project: ctx.project } : {}),
    ...(ctx.cwd ? { cwd: ctx.cwd } : {}),
    ...(ctx.branch ? { branch: ctx.branch } : {}),
    ...(msgs.length > 0 ? { recent_messages: msgs } : {}),
  });

  let payload = makePayload(messages, ctx.title);
  while (messages.length > 0 && JSON.stringify(payload).length > MAX_PAYLOAD_JSON_CHARS) {
    messages = messages.slice(1);
    payload = makePayload(messages, ctx.title);
  }
  if (JSON.stringify(payload).length > MAX_PAYLOAD_JSON_CHARS && ctx.title) {
    payload = makePayload(messages, compactText(ctx.title, 64));
  }
  return payload;
}
