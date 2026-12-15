/** Adapter and client match these dialog strings; reword them only here. */
export const CLAUDE_RESUME_COMPACTION_NEVER_ANSWER = "Don't ask again";
export const CLAUDE_RESUME_COMPACTION_COMPACT_ANSWER = "Compact and continue";

export function formatClaudeResumeCompactionQuestion(input: {
  readonly ageMinutes: number;
  readonly estimatedTokens: number;
}): string {
  const ageLabel =
    input.ageMinutes >= 60
      ? `${Math.floor(input.ageMinutes / 60)}h ${input.ageMinutes % 60}m`
      : `${input.ageMinutes}m`;
  return `This session is ${ageLabel} old and uses ${input.estimatedTokens.toLocaleString("en-US")} tokens. Compact it before continuing?`;
}

const CLAUDE_RESUME_COMPACTION_QUESTION_PATTERN =
  /^This session is (\d+h \d+m|\d+m) old and uses \d{1,3}(?:,\d{3})* tokens\. Compact it before continuing\?$/u;

export function isClaudeResumeCompactionQuestion(question: string): boolean {
  return CLAUDE_RESUME_COMPACTION_QUESTION_PATTERN.test(question);
}

/**
 * The session age from an answered resume question whose answer was to compact, or null. Answers
 * are keyed by question id, and the id may itself be the question text.
 */
export function claudeResumeCompactionAge(questionAnswer: {
  readonly questionTextById?: Readonly<Record<string, string>> | undefined;
  readonly answers: Readonly<Record<string, unknown>>;
}): string | null {
  for (const [id, answer] of Object.entries(questionAnswer.answers)) {
    const age = CLAUDE_RESUME_COMPACTION_QUESTION_PATTERN.exec(
      questionAnswer.questionTextById?.[id] ?? id,
    )?.[1];
    const chosen = Array.isArray(answer) ? answer : [answer];
    if (age !== undefined && chosen.includes(CLAUDE_RESUME_COMPACTION_COMPACT_ANSWER)) return age;
  }
  return null;
}

/**
 * Context size below which T3 does not suggest or run a Claude compaction:
 * the stale-thread Compact chip and idle compaction. Matches Claude Code's
 * idleCompaction default of 200K.
 */
export const COMPACTION_SUGGESTION_MIN_TOKENS = 200_000;

/**
 * Antigravity's prompt cache lasts 5 minutes and uncached Gemini input is billed in full, so
 * idle Antigravity threads compact from a much smaller context than Claude ones.
 */
const ANTIGRAVITY_IDLE_COMPACTION_MIN_TOKENS = 50_000;

/** Antigravity reports no prompt cache expiry; its cache lasts 5 minutes after a request. */
export const ANTIGRAVITY_PROMPT_CACHE_TTL_MS = 5 * 60_000;

/** Compact about 4 minutes into an idle Antigravity spell, while the 5-minute cache is warm. */
export const ANTIGRAVITY_IDLE_COMPACTION_LEAD_MS = 60_000;

const IDLE_COMPACTION_SUPPORTED_DRIVERS = ["claudeAgent", "antigravity"] as const;
export type IdleCompactionDriver = (typeof IDLE_COMPACTION_SUPPORTED_DRIVERS)[number];

export function supportsIdleCompactionDriver(
  driver: string | null | undefined,
): driver is IdleCompactionDriver {
  return IDLE_COMPACTION_SUPPORTED_DRIVERS.some((supported) => supported === driver);
}

export function idleCompactionMinTokens(driver: IdleCompactionDriver): number {
  return driver === "antigravity"
    ? ANTIGRAVITY_IDLE_COMPACTION_MIN_TOKENS
    : COMPACTION_SUGGESTION_MIN_TOKENS;
}
