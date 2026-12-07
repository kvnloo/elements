/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useSyncExternalStore } from "react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { resolveThreadProviderInstance } from "../../features/threads/thread-provider-instance";

export type HomeStatusFilter = "all" | "needs_you" | "working" | "unread" | "snoozed" | "settled";

export const HOME_STATUS_FILTERS: ReadonlyArray<{
  readonly id: HomeStatusFilter;
  readonly label: string;
}> = [
  { id: "all", label: "All" },
  { id: "needs_you", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "unread", label: "Unread" },
  { id: "snoozed", label: "Snoozed" },
  { id: "settled", label: "Settled" },
];

export interface HomeExtraFilters {
  readonly searchQuery: string;
  readonly harness: string | null;
  readonly bot: string | null;
  readonly status: HomeStatusFilter;
  readonly sheetOpen: boolean;
}

const DEFAULT_STATE: HomeExtraFilters = {
  searchQuery: "",
  harness: null,
  bot: null,
  status: "all",
  sheetOpen: false,
};

let state: HomeExtraFilters = DEFAULT_STATE;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getHomeExtraFilters(): HomeExtraFilters {
  return state;
}

export function useHomeExtraFilters(): HomeExtraFilters {
  return useSyncExternalStore(subscribe, getHomeExtraFilters, getHomeExtraFilters);
}

export function patchHomeExtraFilters(patch: Partial<HomeExtraFilters>): void {
  const next: HomeExtraFilters = { ...state, ...patch };
  if (
    next.searchQuery === state.searchQuery &&
    next.harness === state.harness &&
    next.bot === state.bot &&
    next.status === state.status &&
    next.sheetOpen === state.sheetOpen
  ) {
    return;
  }
  state = next;
  emit();
}

export function setHomeSearchQuery(query: string): void {
  patchHomeExtraFilters({ searchQuery: query });
}

export function setHomeHarnessFilter(harness: string | null): void {
  const normalized = harness ? normalizeHarnessId(harness) : null;
  patchHomeExtraFilters({
    harness: normalized,
    // Clearing harness to a non-Hermes harness clears any Hermes bot sub-filter.
    ...(normalized !== null && normalized !== "hermes" ? { bot: null } : {}),
  });
}

export function setHomeBotFilter(bot: string | null): void {
  const normalized = bot ? bot.trim().toLowerCase() : null;
  patchHomeExtraFilters({
    bot: normalized || null,
    ...(normalized ? { harness: "hermes" } : {}),
  });
}

export function setHomeStatusFilter(status: HomeStatusFilter): void {
  patchHomeExtraFilters({ status });
}

export function setHomeFilterSheetOpen(open: boolean): void {
  patchHomeExtraFilters({ sheetOpen: open });
}

export function resetHomeExtraFilters(options?: { readonly keepSearch?: boolean }): void {
  patchHomeExtraFilters({
    ...(options?.keepSearch ? {} : { searchQuery: "" }),
    harness: null,
    bot: null,
    status: "all",
  });
}

const HARNESS_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude",
  claudeagent: "claude",
  "claude-agent": "claude",
  "claude code": "claude",
  hermes: "hermes",
  antigravity: "antigravity",
  agy: "antigravity",
  gemini: "antigravity",
  codex: "codex",
  opencode: "opencode",
  cursor: "cursor",
  kiro: "kiro",
  pi: "pi",
  grok: "grok",
  "grok-build": "grok",
  grokbuild: "grok",
  muse: "muse",
  "muse-code": "muse",
};

const HARNESS_LABELS: Readonly<Record<string, string>> = {
  hermes: "Hermes",
  claude: "Claude",
  antigravity: "Antigravity",
  codex: "Codex",
  opencode: "OpenCode",
  cursor: "Cursor",
  kiro: "Kiro",
  pi: "Pi",
  grok: "Grok",
  muse: "Muse",
};

export function normalizeHarnessId(raw: string | null | undefined): string {
  if (!raw) return "other";
  const key = raw.trim().toLowerCase();
  return HARNESS_ALIASES[key] ?? key;
}

export function harnessDisplayLabel(harness: string): string {
  const normalized = normalizeHarnessId(harness);
  return HARNESS_LABELS[normalized] ?? normalized.slice(0, 1).toUpperCase() + normalized.slice(1);
}

export function resolveThreadHarness(
  thread: EnvironmentThreadShell,
  providersByEnvironmentId?: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
): string {
  const resolved = resolveThreadProviderInstance(
    providersByEnvironmentId?.get(thread.environmentId),
    thread,
  );
  if (resolved) return normalizeHarnessId(resolved.driverKind);
  const fromSelection = (thread.modelSelection as { readonly provider?: string }).provider;
  if (fromSelection) return normalizeHarnessId(fromSelection);
  const instance = String(thread.runtime?.providerInstanceId ?? thread.providerInstanceId ?? "");
  if (instance.toLowerCase().includes("hermes")) return "hermes";
  if (instance.toLowerCase().includes("claude")) return "claude";
  if (instance.toLowerCase().includes("antigravity")) return "antigravity";
  if (instance.toLowerCase().includes("codex")) return "codex";
  return "other";
}

export function isThreadWorking(thread: EnvironmentThreadShell): boolean {
  const status = thread.runtime?.status;
  return (
    status === "running" ||
    status === "starting" ||
    thread.remoteWorking === true ||
    thread.pendingBackgroundTasks.length > 0
  );
}

export function isThreadNeedsYou(thread: EnvironmentThreadShell): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.hasActionableProposedPlan ||
    (thread.pendingGuestMessageCount ?? 0) > 0
  );
}

export function isThreadSnoozed(thread: EnvironmentThreadShell, nowMs = Date.now()): boolean {
  if (!thread.snoozedUntil) return false;
  const until = Date.parse(thread.snoozedUntil);
  return Number.isFinite(until) && until > nowMs;
}

export function isThreadSettled(thread: EnvironmentThreadShell): boolean {
  return thread.settledOverride === "settled" || thread.settledAt !== null;
}

export function isThreadUnread(thread: EnvironmentThreadShell): boolean {
  if (thread.lastVisitedAt == null) return false;
  const completedAt = thread.latestRun?.completedAt ?? thread.updatedAt;
  return Date.parse(completedAt) > Date.parse(thread.lastVisitedAt);
}

export function matchesThreadExtraFilters(
  thread: EnvironmentThreadShell,
  filters: Pick<HomeExtraFilters, "harness" | "bot" | "status">,
  providersByEnvironmentId?: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
  nowMs = Date.now(),
): boolean {
  if (filters.harness !== null) {
    if (resolveThreadHarness(thread, providersByEnvironmentId) !== filters.harness) return false;
  }
  if (filters.bot !== null) {
    // Only Hermes threads carry a bot/profile association; match against provider instance or title.
    if (resolveThreadHarness(thread, providersByEnvironmentId) !== "hermes") return false;
    const instance = String(thread.providerInstanceId ?? "").toLowerCase();
    const title = thread.title.toLowerCase();
    const bot = filters.bot.toLowerCase();
    if (!instance.includes(bot) && !title.includes(bot)) return false;
  }
  switch (filters.status) {
    case "all":
      return true;
    case "needs_you":
      return isThreadNeedsYou(thread);
    case "working":
      return isThreadWorking(thread);
    case "unread":
      return isThreadUnread(thread);
    case "snoozed":
      return isThreadSnoozed(thread, nowMs);
    case "settled":
      return isThreadSettled(thread);
  }
}

export function countActiveHomeFilters(input: {
  readonly selectedEnvironmentId: EnvironmentId | null;
  readonly selectedProjectKey: string | null;
  readonly harness: string | null;
  readonly bot: string | null;
  readonly status: HomeStatusFilter;
}): number {
  let count = 0;
  if (input.selectedEnvironmentId !== null) count += 1;
  if (input.selectedProjectKey !== null) count += 1;
  if (input.harness !== null) count += 1;
  if (input.bot !== null) count += 1;
  if (input.status !== "all") count += 1;
  return count;
}

/** True when composer text should act as a live list filter (plain words, not `/cmd` or `$sh`). */
export function composerTextToSearchQuery(text: string): string {
  const trimmed = text.trim();
  if (
    trimmed === "" ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("$") ||
    trimmed.startsWith("@")
  ) {
    return "";
  }
  return trimmed;
}
