import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type { NeedsYouItem } from "@t3tools/z0-cards/needs-you";

const NO_LINES: ReadonlyArray<string> = [];

/** Stable snapshot: `useSyncExternalStore` loops forever if a selector returns a fresh `[]`. */
export const selectInlineLines = (
  inline: Readonly<Record<string, ReadonlyArray<string>>>,
  cardId: string | undefined,
): ReadonlyArray<string> => (cardId ? (inline[cardId] ?? NO_LINES) : NO_LINES);

/** Only a plain file read is low risk. Everything else, and any override, needs its own tap. */
export function approvalRisk(approval: ChildThreadApproval["approval"]): "low" | "high" {
  return approval.requestKind === "file-read" &&
    !approval.fullAccessOverride &&
    !approval.pushHooks &&
    approval.responseCapability === "live"
    ? "low"
    : "high";
}

export const needsYouItemId = (entry: ChildThreadApproval): string =>
  JSON.stringify([entry.thread.environmentId, entry.thread.threadId, entry.approval.requestId]);

/** One dock item per open approval. The id is the full request key, so the dock never double-counts. */
export function toNeedsYouItems(
  entries: ReadonlyArray<ChildThreadApproval>,
): ReadonlyArray<NeedsYouItem> {
  return entries.map((entry) => ({
    id: needsYouItemId(entry),
    threadId: String(entry.thread.threadId),
    kind: "approval",
    title: entry.title,
    reason: entry.approval.reason ?? entry.approval.detail ?? entry.approval.requestKind,
    waitingSince: Date.parse(entry.approval.createdAt) || 0,
    risk: approvalRisk(entry.approval),
  }));
}
