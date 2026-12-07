/**
 * Tolerant fuzzy subsequence and conversational fallback search for Elements thread lists.
 * Complements strict `paletteSearch.ts` without changing upstream exact/prefix ranking.
 */

const COMBINING_MARKS = /\p{M}/gu;

const CONVERSATIONAL_STOPWORDS = new Set([
  "a",
  "about",
  "all",
  "already",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "being",
  "by",
  "can",
  "chat",
  "chats",
  "convo",
  "conversation",
  "conversations",
  "could",
  "did",
  "do",
  "does",
  "earlier",
  "find",
  "for",
  "from",
  "get",
  "had",
  "has",
  "have",
  "having",
  "help",
  "how",
  "i",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "last",
  "let",
  "like",
  "look",
  "looking",
  "me",
  "my",
  "of",
  "on",
  "one",
  "or",
  "our",
  "out",
  "pull",
  "recent",
  "related",
  "remember",
  "search",
  "session",
  "sessions",
  "show",
  "some",
  "talk",
  "talked",
  "talking",
  "that",
  "the",
  "their",
  "them",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "this",
  "those",
  "thread",
  "threads",
  "to",
  "up",
  "us",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "work",
  "working",
  "would",
  "you",
  "your",
]);

const NL_LEADING_CUES =
  /^(?:where|what|which|when|how|why|find|show|pull|look|remember|that|the\s+(?:chat|thread|one|convo|session)|we\s+|i\s+)/i;

export function normalizeFuzzyText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/['’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function isWordBoundary(source: string, index: number): boolean {
  if (index <= 0) return true;
  const prev = source[index - 1]!;
  const curr = source[index]!;
  if (!/[a-z0-9]/i.test(prev)) return true;
  // camelCase boundary on original text if preserved, or digit/letter transition
  if (/[0-9]/.test(prev) !== /[0-9]/.test(curr)) return true;
  return false;
}

/**
 * Extracts meaningful non-stopword tokens for fuzzy + server OR-search candidate retrieval.
 * Falls back to all non-empty words if every word in the query was a stopword.
 */
export function extractContentTokens(query: string): ReadonlyArray<string> {
  const raw = normalizeFuzzyText(query)
    .split(/[^a-z0-9_+#.-]+/)
    .map((token) => token.replace(/^[-.]+|[-.]+$/g, ""))
    .filter((token) => token.length > 0);
  if (raw.length === 0) return [];
  const filtered = raw.filter((token) => token.length >= 2 && !CONVERSATIONAL_STOPWORDS.has(token));
  const chosen = filtered.length > 0 ? filtered : raw.filter((token) => token.length >= 2);
  return [...new Set(chosen)];
}

/**
 * Lightweight character-level subsequence fuzzy matcher (fzf-inspired).
 * Returns a score in [0, 1], or 0 when `needle` is not an ordered subsequence of `haystack`
 * or the match is too sparse/noisy for short queries.
 */
export function scoreFuzzySubsequence(needleRaw: string, haystackRaw: string): number {
  const needle = normalizeFuzzyText(needleRaw).replace(/\s+/g, "");
  const haystack = normalizeFuzzyText(haystackRaw);
  if (needle.length < 2 || haystack.length === 0 || needle.length > haystack.length) {
    return 0;
  }

  // Fast exact substring shortcut.
  const exactIndex = haystack.indexOf(needle);
  if (exactIndex !== -1) {
    const boundary = isWordBoundary(haystack, exactIndex);
    const lengthRatio = needle.length / Math.max(haystack.length, needle.length);
    return Math.min(1, (boundary ? 0.92 : 0.78) + 0.08 * lengthRatio);
  }

  // Try starting at each occurrence of needle[0] (preferring word boundaries) and keep the
  // highest-scoring tight alignment so an accidental earlier letter never sabotages a tight
  // subsequence later in the title (e.g. "lqd gls" in "Elements & Liquid Glass").
  let bestScore = 0;
  let attempts = 0;
  for (
    let firstIdx = haystack.indexOf(needle[0]!);
    firstIdx !== -1 && attempts < 12;
    firstIdx = haystack.indexOf(needle[0]!, firstIdx + 1)
  ) {
    attempts += 1;
    const positions: number[] = [firstIdx];
    let cursor = firstIdx + 1;
    let failed = false;
    for (let i = 1; i < needle.length; i++) {
      const ch = needle[i]!;
      let chosen = -1;
      let firstHit = -1;
      const prevPos = positions.at(-1)!;
      for (let j = cursor; j < haystack.length; j++) {
        if (haystack[j] === ch) {
          if (firstHit === -1) firstHit = j;
          if (j === prevPos + 1 || isWordBoundary(haystack, j)) {
            chosen = j;
            break;
          }
        }
      }
      // Prefer the immediate hit if choosing a far-away boundary explodes the span.
      const idx = chosen !== -1 && (firstHit === -1 || chosen - firstHit <= 12) ? chosen : firstHit;
      if (idx === -1) {
        failed = true;
        break;
      }
      positions.push(idx);
      cursor = idx + 1;
    }
    if (failed) continue;

    const start = positions[0]!;
    const end = positions.at(-1)!;
    const span = end - start + 1;

    // Reject ultra-dispersed coincidental subsequences on short needles ("abc" spread across 80 chars).
    const maxAllowedSpan = Math.max(needle.length * 4.5, needle.length + 14);
    if (needle.length <= 4 && span > maxAllowedSpan) {
      continue;
    }

    let consecutive = 0;
    let boundaries = 0;
    let totalGap = 0;
    for (let i = 0; i < positions.length; i++) {
      const pos = positions[i]!;
      if (isWordBoundary(haystack, pos)) boundaries++;
      if (i > 0) {
        const gap = pos - positions[i - 1]! - 1;
        if (gap === 0) consecutive++;
        else totalGap += gap;
      }
    }

    // Require meaningful structure (boundary or consecutive letters) for very short needles.
    if (needle.length <= 3 && boundaries < 2 && consecutive === 0) {
      continue;
    }

    const compactness = needle.length / span;
    const consecutiveRatio = needle.length > 1 ? consecutive / (needle.length - 1) : 1;
    const boundaryRatio = boundaries / needle.length;
    const startBoundaryBonus = isWordBoundary(haystack, start) ? 0.1 : 0;
    const gapPenalty = Math.min(0.35, totalGap / Math.max(28, span * 3));

    const candidateScore =
      0.26 +
      0.38 * compactness +
      0.22 * consecutiveRatio +
      0.2 * boundaryRatio +
      startBoundaryBonus -
      gapPenalty;
    if (candidateScore > bestScore) {
      bestScore = candidateScore;
    }
  }

  return Math.max(0, Math.min(0.95, bestScore));
}

/**
 * Bounded Damerau-Levenshtein distance <= 2 for typo-tolerant word matching.
 */
export function isWithinEditDistance(a: string, b: string, maxDist: 1 | 2): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > maxDist) return false;
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return Math.max(m, n) <= maxDist;

  // Standard DP with adjacent transposition.
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }
      dp[i]![j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return false;
  }
  return dp[m]![n]! <= maxDist;
}

function stemToken(token: string): string {
  if (token.length <= 4) return token;
  if (token.endsWith("ies") && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith("ing") && token.length > 6) return token.slice(0, -3);
  if (token.endsWith("ed") && token.length > 5) return token.slice(0, -2);
  if (token.endsWith("es") && token.length > 5) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss") && token.length > 4) return token.slice(0, -1);
  return token;
}

function scoreTokenAgainstWords(
  token: string,
  words: ReadonlyArray<string>,
  fullText: string,
): number {
  const stemmed = stemToken(token);
  let best = 0;
  for (const word of words) {
    if (word === token || (stemmed.length >= 4 && stemToken(word) === stemmed)) {
      return 1;
    }
    if (word.startsWith(token) || (stemmed.length >= 4 && word.startsWith(stemmed))) {
      best = Math.max(best, 0.85);
      continue;
    }
    if (token.length >= 4 && word.includes(token)) {
      best = Math.max(best, 0.62);
      continue;
    }
    if (token.length >= 4 && word.length >= 4 && word[0] === token[0]) {
      const dist: 1 | 2 = token.length >= 7 ? 2 : 1;
      if (isWithinEditDistance(token, word, dist)) {
        best = Math.max(best, dist === 1 ? 0.68 : 0.52);
      }
    }
    // Consonant-skeleton / abbreviation match within a single word ("lqd" -> "liquid", "dmnds" -> "diamonds").
    if (
      best < 0.65 &&
      token.length >= 3 &&
      word.length > token.length &&
      word.length <= token.length * 3 + 2 &&
      word[0] === token[0]
    ) {
      const wordSubseq = scoreFuzzySubsequence(token, word);
      if (wordSubseq >= 0.45) {
        best = Math.max(best, wordSubseq * 0.78);
      }
    }
  }
  if (best < 0.5 && token.length >= 3) {
    const subseq = scoreFuzzySubsequence(token, fullText);
    if (subseq >= 0.45) {
      best = Math.max(best, subseq * 0.65);
    }
  }
  return best;
}

export interface FuzzyThreadCandidate {
  readonly title: string;
  readonly branch?: string | null;
  readonly projectTitle?: string | null;
  readonly prTitles?: ReadonlyArray<string>;
  readonly previewText?: string | null;
  readonly activityAtMs?: number | null;
}

export interface FuzzyThreadScore {
  readonly score: number;
  readonly matchedTokens: number;
  readonly totalTokens: number;
}

/**
 * Scores a thread against a fuzzy or natural-language query.
 * Unlike strict AND search, partial token overlap, stemmed forms, typos, and ordered subsequences
 * all contribute cleanly so users find threads even when they misremember exact wording.
 */
export function scoreFuzzyThreadCandidate(
  query: string,
  candidate: FuzzyThreadCandidate,
  nowMs?: number,
): FuzzyThreadScore | null {
  const normalizedQuery = normalizeFuzzyText(query);
  if (normalizedQuery.length < 2) return null;

  const title = normalizeFuzzyText(candidate.title);
  const branch = normalizeFuzzyText(candidate.branch ?? "");
  const project = normalizeFuzzyText(candidate.projectTitle ?? "");
  const prs = normalizeFuzzyText((candidate.prTitles ?? []).join(" "));
  const preview = normalizeFuzzyText(candidate.previewText ?? "");

  const primaryText = [title, branch, prs].filter(Boolean).join(" ");
  const allText = [primaryText, project, preview].filter(Boolean).join(" ");
  if (allText.length === 0) return null;

  const titleWords = title.split(/[^a-z0-9_+#]+/).filter((w) => w.length > 0);
  const metaWords = [branch, project, prs]
    .join(" ")
    .split(/[^a-z0-9_+#]+/)
    .filter((w) => w.length > 0);
  const previewWords = preview ? preview.split(/[^a-z0-9_+#]+/).filter((w) => w.length > 0) : [];

  // 1. Direct subsequence score on title (great for "lqd gls", "dmnds", "elmux", "swprds").
  const titleSubseq = scoreFuzzySubsequence(normalizedQuery, title);
  const branchSubseq = branch ? scoreFuzzySubsequence(normalizedQuery, branch) * 0.82 : 0;
  let bestScore = Math.max(titleSubseq, branchSubseq);

  // 2. Relaxed multi-token coverage across title + metadata + preview.
  const tokens = extractContentTokens(normalizedQuery);
  let matchedTokens = 0;
  let weightedTokenSum = 0;

  for (const token of tokens) {
    const titleHit = titleWords.length > 0 ? scoreTokenAgainstWords(token, titleWords, title) : 0;
    const metaHit =
      metaWords.length > 0
        ? scoreTokenAgainstWords(token, metaWords, `${branch} ${project} ${prs}`) * 0.8
        : 0;
    const previewHit =
      previewWords.length > 0 ? scoreTokenAgainstWords(token, previewWords, preview) * 0.65 : 0;
    const tokenBest = Math.max(titleHit, metaHit, previewHit);
    if (tokenBest >= 0.42) {
      matchedTokens += 1;
      weightedTokenSum += tokenBest;
    }
  }

  if (tokens.length > 0 && matchedTokens > 0) {
    const coverage = matchedTokens / tokens.length;
    const meanQuality = weightedTokenSum / matchedTokens;
    // Allow partial overlap for multi-word queries (e.g. 2 of 4 words, or 1 strong rare word in 2-word query).
    const minCoverage = tokens.length <= 2 ? 0.5 : tokens.length <= 4 ? 0.4 : 0.25;
    if (coverage >= minCoverage || matchedTokens >= 2) {
      const tokenScore = meanQuality * (0.45 + 0.55 * coverage);
      bestScore = Math.max(bestScore, tokenScore);
    }
  }

  // Minimum quality floor so unrelated threads never pollute search results.
  const floor = tokens.length <= 1 ? 0.48 : 0.34;
  if (bestScore < floor) return null;

  // Subtle recency tie-breaker (up to +0.08 for threads active within the last week).
  let recencyBoost = 0;
  if (
    nowMs !== undefined &&
    candidate.activityAtMs !== undefined &&
    candidate.activityAtMs !== null &&
    Number.isFinite(candidate.activityAtMs)
  ) {
    const ageDays = Math.max(0, (nowMs - candidate.activityAtMs) / 86_400_000);
    recencyBoost = 0.08 * Math.exp(-ageDays / 14);
  }

  return {
    score: bestScore + recencyBoost,
    matchedTokens,
    totalTokens: tokens.length,
  };
}

/**
 * Ranks fallback fuzzy matches for items missed by strict search, returning them best-first.
 */
export function rankFuzzyFallbackThreads<T>(
  items: ReadonlyArray<T>,
  query: string,
  toCandidate: (item: T) => FuzzyThreadCandidate,
  options?: { readonly nowMs?: number; readonly limit?: number },
): Array<{ readonly item: T; readonly score: number }> {
  const nowMs = options?.nowMs;
  const scored: Array<{ readonly item: T; readonly score: number }> = [];
  for (const item of items) {
    const result = scoreFuzzyThreadCandidate(query, toCandidate(item), nowMs);
    if (result !== null) {
      scored.push({ item, score: result.score });
    }
  }
  scored.sort((left, right) => right.score - left.score);
  return options?.limit === undefined ? scored : scored.slice(0, options.limit);
}

/**
 * Heuristic detector for when a search bar input looks like a natural-language request or topic
 * description that benefits from LLM semantic finding / PM insights.
 */
export function looksLikeNaturalLanguageQuery(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length < 6) return false;
  if (trimmed.includes("?")) return true;
  if (NL_LEADING_CUES.test(trimmed) && trimmed.split(/\s+/).length >= 2) return true;
  return trimmed.split(/\s+/).filter(Boolean).length >= 3;
}
