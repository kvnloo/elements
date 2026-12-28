const hasAnswerText = (answer: string | ReadonlyArray<string>) =>
  typeof answer === "string"
    ? answer.trim().length > 0
    : answer.length > 0 && answer.every((item) => item.trim().length > 0);

/**
 * Leaving optional questions blank, or picking none of several, is a valid answer, but only the
 * button may send nothing at all: a swipe could be a slip.
 */
export function canSwipeAnswers(answers: Readonly<Record<string, string | ReadonlyArray<string>>>) {
  const given = Object.values(answers);
  return (
    given.some(hasAnswerText) &&
    given.every((answer) => typeof answer === "string" || hasAnswerText(answer))
  );
}

interface Keyed {
  readonly key: string;
}

/** Drop local handled/skipped entries once the server stops reporting them so a re-emitted key is shown again. */
export function pruneBlockerKeys<Blocker extends Keyed>(
  keys: ReadonlySet<string>,
  blockers: ReadonlyArray<Blocker>,
): ReadonlySet<string> {
  if (keys.size === 0) return keys;
  const live = new Set(blockers.map(({ key }) => key));
  let changed = false;
  for (const key of keys) {
    if (!live.has(key)) {
      changed = true;
      break;
    }
  }
  if (!changed) return keys;
  const next = new Set<string>();
  for (const key of keys) {
    if (live.has(key)) next.add(key);
  }
  return next;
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
