/** Cards on screen register a measure fn; rects are read at drop/ink time so scrolling never stales them. */
import type { DockableCard } from "@t3tools/z0-phantomat/orb-dock";
import type { InkCard } from "@t3tools/z0-phantomat/ink";

export type MeasuredCard = DockableCard & InkCard;
type Meta = Omit<MeasuredCard, "rect">;
interface Entry {
  readonly meta: Meta;
  readonly measure: () => Promise<DockableCard["rect"] | null>;
}

const entries = new Map<string, Entry>();

export function registerCard(entry: Entry): () => void {
  entries.set(entry.meta.id, entry);
  return () => {
    if (entries.get(entry.meta.id) === entry) entries.delete(entry.meta.id);
  };
}

export const registeredCardIds = (): ReadonlyArray<string> => [...entries.keys()];

export async function measureCards(): Promise<ReadonlyArray<MeasuredCard>> {
  const out: MeasuredCard[] = [];
  for (const { meta, measure } of entries.values()) {
    const rect = await measure();
    if (rect) out.push({ ...meta, rect });
  }
  return out;
}
