import type { HermesChatConversation } from "@t3tools/contracts";

import type { HomeStatusFilter } from "../filters/homeFilterStore";

export type HermesChatsStatus =
  | "loading"
  | "ready"
  /** Server answered but has no Hermes home. */
  | "hermes-off"
  /** Server has Hermes but could not read any profile store. */
  | "unavailable"
  /** Server predates `hermes.chatList`; the list is not empty, it cannot exist. */
  | "unsupported"
  /** Request failed for another reason. */
  | "error";

const UNSUPPORTED_RPC_ERROR = /unknown|unsupported|not[ _-]?found|not[ _-]?implemented|no handler/i;

/** Tells an old server that lacks the RPC apart from an empty or failing one. */
export function hermesChatsStatus(input: {
  readonly availability: string | null;
  readonly error: string | null;
}): HermesChatsStatus {
  if (input.availability === "ready") return "ready";
  if (input.availability === "hermes-off") return "hermes-off";
  if (input.availability === "unavailable") return "unavailable";
  if (input.error !== null) {
    return UNSUPPORTED_RPC_ERROR.test(input.error) ? "unsupported" : "error";
  }
  return "loading";
}

/** One line telling the user why no Hermes chats show; null when nothing is wrong. */
export function hermesChatsNotice(status: HermesChatsStatus): string | null {
  switch (status) {
    case "unsupported":
      return "This server is too old to list Hermes chats. Update T3 on the host.";
    case "unavailable":
      return "Hermes chats could not be read on this server.";
    case "error":
      return "Hermes chats failed to load. Pull to retry.";
    default:
      return null;
  }
}

export function formatHermesConversationTitle(conv: HermesChatConversation): string {
  const title = conv.title?.trim();
  if (title) return title;
  const display = conv.displayName?.trim();
  if (display) return display;
  const preview = conv.latestMessagePreview?.trim();
  if (preview) return preview.length > 64 ? `${preview.slice(0, 63)}…` : preview;
  return `${conv.profile} · ${conv.platform}`;
}

export function formatHermesRelativeAge(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const deltaSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (deltaSec < 60) return "now";
  const mins = Math.floor(deltaSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function filterHermesConversations<T extends HermesChatConversation>(
  conversations: ReadonlyArray<T>,
  filters: {
    readonly searchQuery: string;
    readonly harness: string | null;
    readonly bot: string | null;
    readonly status: HomeStatusFilter;
  },
): T[] {
  if (filters.harness !== null && filters.harness !== "hermes") return [];
  if (
    filters.status === "snoozed" ||
    filters.status === "settled" ||
    filters.status === "needs_you"
  ) {
    return [];
  }
  const query = filters.searchQuery.trim().toLowerCase();
  const bot = filters.bot?.trim().toLowerCase() ?? null;
  return conversations.filter((conv) => {
    if (bot !== null && conv.profile.toLowerCase() !== bot) return false;
    if (filters.status === "working" && !conv.running) return false;
    if (query.length > 0) {
      const hay = [
        conv.title,
        conv.displayName,
        conv.profile,
        conv.platform,
        conv.userName,
        conv.latestMessagePreview,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}
