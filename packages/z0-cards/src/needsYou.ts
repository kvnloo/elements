/**
 * Needs-You Hero Dock model (#65, DA-012/013). Pure: the host maps its threads in, renders the
 * result, and calls its own approve handler per item. The dock never invents work: `pending`
 * counts only items still open, so it reaches 0 exactly when the last one resolves.
 */

export type NeedsYouKind = "approval" | "input" | "request";

export interface NeedsYouItem {
  readonly id: string;
  readonly threadId: string;
  readonly kind: NeedsYouKind;
  readonly title: string;
  readonly reason: string;
  /** Epoch ms the thread started waiting on the owner. */
  readonly waitingSince: number;
  /** Only low-risk approvals may be bulk-approved. High risk always needs its own tap. */
  readonly risk: "low" | "high";
}

export interface HeroDock {
  readonly pending: number;
  readonly hero: NeedsYouItem | null;
  /** Item to surface after the hero resolves (#55 next action). */
  readonly next: NeedsYouItem | null;
  readonly bulkApprovable: ReadonlyArray<NeedsYouItem>;
  readonly label: string;
}

const KIND_RANK: Readonly<Record<NeedsYouKind, number>> = { approval: 0, input: 1, request: 2 };

/** High-risk first, then approvals before questions, then longest waiting. Stable and total. */
export function compareNeedsYou(a: NeedsYouItem, b: NeedsYouItem): number {
  if (a.risk !== b.risk) return a.risk === "high" ? -1 : 1;
  if (a.kind !== b.kind) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (a.waitingSince !== b.waitingSince) return a.waitingSince - b.waitingSince;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function buildHeroDock(items: ReadonlyArray<NeedsYouItem>): HeroDock {
  const seen = new Set<string>();
  const open = items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
  const sorted = [...open].sort(compareNeedsYou);
  const bulkApprovable = sorted.filter((item) => item.kind === "approval" && item.risk === "low");
  const pending = sorted.length;
  return {
    pending,
    hero: sorted[0] ?? null,
    next: sorted[1] ?? null,
    bulkApprovable,
    label: pending === 0 ? "All clear" : pending === 1 ? "1 needs you" : `${pending} need you`,
  };
}

/** Result of resolving ids: the dock afterwards. Resolving unknown ids is a no-op (idempotent). */
export function resolveNeedsYou(
  items: ReadonlyArray<NeedsYouItem>,
  resolvedIds: ReadonlyArray<string>,
): ReadonlyArray<NeedsYouItem> {
  const done = new Set(resolvedIds);
  return items.filter((item) => !done.has(item.id));
}
