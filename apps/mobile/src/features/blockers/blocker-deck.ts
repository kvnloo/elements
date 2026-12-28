/**
 * Leaving optional questions blank, or picking none of several, is a valid answer, but only the
 * button may send nothing at all: a swipe could be a slip.
 */
export function canSwipeAnswers(answers: Readonly<Record<string, string | ReadonlyArray<string>>>) {
  const given = Object.values(answers);
  return (
    given.some((answer) => answer.length > 0) &&
    given.every((answer) => typeof answer === "string" || answer.length > 0)
  );
}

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
