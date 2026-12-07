import type { HermesChatConversation } from "@t3tools/contracts";

import type { HomeStatusFilter } from "../filters/homeFilterStore";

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
