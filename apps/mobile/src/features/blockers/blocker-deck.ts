interface Keyed {
  readonly key: string;
}

/**
 * The card to show. The one on screen stays while it still waits, so a blocker that arrives
 * meanwhile never replaces it under the user's finger.
 */
export function blockerDeck<Blocker extends Keyed>(
  blockers: ReadonlyArray<Blocker>,
  handled: ReadonlySet<string>,
  skipped: ReadonlySet<string>,
  shownKey: string | null,
) {
  const waiting = blockers.filter(({ key }) => !handled.has(key));
  const queue = waiting.filter(({ key }) => !skipped.has(key));
  return {
    current: queue.find(({ key }) => key === shownKey) ?? queue[0] ?? null,
    waiting: waiting.length,
    skippedCount: waiting.length - queue.length,
  };
}
