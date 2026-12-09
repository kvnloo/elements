export type TimelineTurnState = "done" | "needs-you" | "error" | "live";

export interface TimelineTurnInput {
  readonly id: string;
  readonly feedIndex: number;
  readonly messageId?: string;
  readonly role?: string;
  readonly text?: string;
  readonly streaming?: boolean;
  readonly hasFailure?: boolean;
  readonly hasPendingApproval?: boolean;
}

export interface TimelineTurn {
  readonly id: string;
  readonly messageId: string;
  readonly feedIndex: number;
  readonly turnIndex: number;
  readonly totalTurns: number;
  readonly promptPreview: string;
  readonly replyPreview: string;
  readonly state: TimelineTurnState;
  readonly wordCount: number;
  readonly prUrl?: string;
  readonly filePath?: string;
}

export interface TimelineBin {
  readonly index: number;
  readonly startTurnIndex: number;
  readonly endTurnIndex: number;
  readonly primaryTurnIndex: number;
  readonly pillWidthDp: number;
  readonly state: TimelineTurnState;
}

export interface TimelineRailBounds {
  readonly top: number;
  readonly height: number;
}

const STATE_RANK: Readonly<Record<TimelineTurnState, number>> = {
  done: 0,
  live: 1,
  "needs-you": 2,
  error: 3,
};

const PR_URL_RE = /https:\/\/github\.com\/[^\s)\]]+\/pull\/\d+/i;
const FILE_PATH_RE = /(?:^|\s)([./\w-]+\.(?:tsx?|jsx?|kt|py|md|json|ya?ml))(?=$|\s|:|,)/i;

function compactSnippet(raw: string | undefined, maxLen = 96): string {
  const clean = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function countWords(raw: string | undefined): number {
  const clean = (raw ?? "").trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

function mergeState(a: TimelineTurnState, b: TimelineTurnState): TimelineTurnState {
  return STATE_RANK[a] >= STATE_RANK[b] ? a : b;
}

/** Log-scaled pill width (8..22dp) proportional to turn content density. */
export function computeTimelinePillWidth(wordCount: number): number {
  const clamped = Math.max(0, wordCount);
  return Math.round(Math.min(22, Math.max(8, 8 + Math.log1p(clamped) * 2.5)));
}

/** Extracts user-anchored conversation turns from linear feed items. */
export function extractTimelineTurns(entries: ReadonlyArray<TimelineTurnInput>): TimelineTurn[] {
  const rawTurns: Array<Omit<TimelineTurn, "turnIndex" | "totalTurns">> = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.role !== "user") continue;

    let replyPreview = "";
    let words = countWords(entry.text);
    let state: TimelineTurnState = entry.streaming ? "live" : "done";
    let prUrl: string | undefined;
    let filePath: string | undefined;

    for (let j = i + 1; j < entries.length; j += 1) {
      const next = entries[j]!;
      if (next.role === "user") break;
      if (next.hasFailure) state = mergeState(state, "error");
      if (next.hasPendingApproval) state = mergeState(state, "needs-you");
      if (next.streaming) state = mergeState(state, "live");
      const text = next.text ?? "";
      words += countWords(text);
      if (!prUrl) prUrl = PR_URL_RE.exec(text)?.[0];
      if (!filePath) filePath = FILE_PATH_RE.exec(text)?.[1];
      if (next.role === "assistant" && text.trim().length > 0 && !replyPreview) {
        replyPreview = compactSnippet(text, 100);
      }
    }

    if (!prUrl) prUrl = PR_URL_RE.exec(entry.text ?? "")?.[0];
    if (!filePath) filePath = FILE_PATH_RE.exec(entry.text ?? "")?.[1];

    rawTurns.push({
      id: entry.id,
      messageId: entry.messageId ?? entry.id,
      feedIndex: entry.feedIndex,
      promptPreview: compactSnippet(entry.text, 92) || "Prompt",
      replyPreview: replyPreview || (state === "live" ? "Working…" : "No text reply"),
      state,
      wordCount: words,
      ...(prUrl ? { prUrl } : {}),
      ...(filePath ? { filePath } : {}),
    });
  }

  const totalTurns = rawTurns.length;
  return rawTurns.map((turn, turnIndex) => ({
    ...turn,
    turnIndex,
    totalTurns,
  }));
}

/** Folds dense turn sequences into binned track pills with worst-state precedence. */
export function computeTimelineBins(
  turns: ReadonlyArray<TimelineTurn>,
  trackHeight: number,
  minPitchDp = 12,
): TimelineBin[] {
  if (turns.length === 0) return [];
  const safeHeight = Math.max(minPitchDp, trackHeight);
  const maxBins = Math.max(1, Math.floor(safeHeight / minPitchDp));
  const binCount = Math.min(turns.length, maxBins);
  const bins: TimelineBin[] = [];

  for (let b = 0; b < binCount; b += 1) {
    const startTurnIndex = Math.floor((b * turns.length) / binCount);
    const endTurnIndex = Math.max(
      startTurnIndex,
      Math.floor(((b + 1) * turns.length) / binCount) - 1,
    );
    let bestState: TimelineTurnState = "done";
    let bestWords = 0;
    let primaryTurnIndex = startTurnIndex;

    for (let t = startTurnIndex; t <= endTurnIndex; t += 1) {
      const candidate = turns[t]!;
      if (STATE_RANK[candidate.state] > STATE_RANK[bestState]) {
        bestState = candidate.state;
        primaryTurnIndex = t;
      }
      if (candidate.wordCount > bestWords) {
        bestWords = candidate.wordCount;
        if (STATE_RANK[candidate.state] === STATE_RANK[bestState]) {
          primaryTurnIndex = t;
        }
      }
    }

    bins.push({
      index: b,
      startTurnIndex,
      endTurnIndex,
      primaryTurnIndex,
      pillWidthDp: computeTimelinePillWidth(bestWords),
      state: bestState,
    });
  }
  return bins;
}

/** Computes vertical rail bounds between top and bottom safe chrome insets. */
export function computeRailBounds(
  containerHeight: number,
  topInset: number,
  bottomInset: number,
): TimelineRailBounds {
  const safeTop = Math.max(8, topInset);
  const available = Math.max(80, containerHeight - safeTop - Math.max(16, bottomInset));
  const height = Math.min(340, available);
  const top = safeTop + Math.max(0, (available - height) / 2);
  return { top, height };
}

/** Maps a track-relative Y coordinate to a clamped bin index (`0..binCount-1`). */
export function resolveTargetAtY(y: number, trackHeight: number, binCount: number): number {
  "worklet";
  if (binCount <= 1 || trackHeight <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, y / trackHeight));
  return Math.min(binCount - 1, Math.max(0, Math.round(ratio * (binCount - 1))));
}

/** Maps a visible feed index back to its nearest enclosing conversation turn index. */
export function resolveActiveTurnForVisibleIndex(
  turns: ReadonlyArray<Pick<TimelineTurn, "feedIndex">>,
  visibleFeedIndex: number,
): number {
  if (turns.length === 0) return 0;
  let active = 0;
  for (let i = 0; i < turns.length; i += 1) {
    if (turns[i]!.feedIndex <= visibleFeedIndex) active = i;
    else break;
  }
  return active;
}

export interface TimelineRailEdge {
  /** Which screen edge the capsule, preview card and latest chip dock to. */
  readonly side: "left" | "right";
  readonly capsule: { readonly left?: number; readonly right?: number };
  readonly card: { readonly left?: number; readonly right?: number };
  readonly chip: { readonly left?: number; readonly right?: number };
  readonly pillAlign: "flex-start" | "flex-end";
  readonly hitSlop: { readonly left: number; readonly right: number };
}

export const TIMELINE_RAIL_INSET = 12;
export const TIMELINE_RAIL_CARD_OFFSET = 52;

/** Mirrors the quick-scroll rail to the thumb side: right-handed keeps right, left-handed uses left. */
export function resolveTimelineRailEdge(side: "left" | "right"): TimelineRailEdge {
  if (side === "left") {
    return {
      side,
      capsule: { left: TIMELINE_RAIL_INSET },
      card: { left: TIMELINE_RAIL_CARD_OFFSET },
      chip: { left: TIMELINE_RAIL_INSET },
      pillAlign: "flex-start",
      hitSlop: { left: 10, right: 16 },
    };
  }
  return {
    side,
    capsule: { right: TIMELINE_RAIL_INSET },
    card: { right: TIMELINE_RAIL_CARD_OFFSET },
    chip: { right: TIMELINE_RAIL_INSET },
    pillAlign: "flex-end",
    hitSlop: { left: 16, right: 10 },
  };
}

/** Idle time after the last rail/card interaction before the preview card auto-hides. */
export const TIMELINE_CARD_IDLE_MS = 1800;
/** Resting rail opacity (bars stay faintly visible like ChatGPT's prompt rail) and active opacity. */
export const TIMELINE_RAIL_REST_OPACITY = 0.4;
export const TIMELINE_RAIL_ACTIVE_OPACITY = 1;

/** True once the card has sat idle long enough to dismiss itself; never while a finger is down. */
export function shouldAutoHideTimelineCard(input: {
  readonly lastInteractionAtMs: number;
  readonly nowMs: number;
  readonly pressing: boolean;
}): boolean {
  if (input.pressing) return false;
  return input.nowMs - input.lastInteractionAtMs >= TIMELINE_CARD_IDLE_MS;
}
