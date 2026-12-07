import type { PullRequestChecksState, ThreadPullRequestLink } from "@t3tools/contracts";

export type AttentionTone = "decide" | "broken" | "waiting" | "calm";

export interface AttentionPullRequest {
  readonly number: number;
  readonly repository: string;
  readonly url: string;
  readonly title: string | null;
  readonly state: "open" | "closed" | "merged" | null;
  readonly isDraft: boolean;
  readonly checks: PullRequestChecksState | null;
  readonly review: "approved" | "changes-requested" | "review-required" | null;
  /** Null when the host has not reported a diff yet; unknown is never zero. */
  readonly diff: {
    readonly additions: number;
    readonly deletions: number;
    readonly files: number | null;
  } | null;
}

export interface AttentionSummary {
  readonly tone: AttentionTone;
  readonly approvals: number;
  readonly pullRequest: AttentionPullRequest | null;
  /** One glanceable line, read first by TalkBack too. */
  readonly headline: string;
}

export interface AttentionThreadInput {
  readonly title: string;
  readonly hasPendingApprovals: boolean;
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
}

function rankLink(link: ThreadPullRequestLink): number {
  const state = link.snapshot?.state;
  return state === "open" ? 2 : state === undefined ? 1 : 0;
}

/** The PR worth a glance: open over unknown over closed/merged, newest link first. */
export function pickAttentionPullRequest(
  links: ReadonlyArray<ThreadPullRequestLink>,
): AttentionPullRequest | null {
  let best: ThreadPullRequestLink | null = null;
  for (const link of links) {
    if (
      best === null ||
      rankLink(link) > rankLink(best) ||
      (rankLink(link) === rankLink(best) && link.linkedAt > best.linkedAt)
    )
      best = link;
  }
  if (best === null) return null;
  const snapshot = best.snapshot;
  const review = snapshot?.reviewDecision;
  return {
    number: best.number,
    repository: best.repository,
    url: best.url,
    title: snapshot?.title ?? null,
    state: snapshot?.state ?? null,
    isDraft: snapshot?.isDraft ?? false,
    checks: snapshot?.checksState ?? null,
    review:
      review === "approved" || review === "changes-requested" || review === "review-required"
        ? review
        : null,
    diff:
      snapshot?.additions === undefined || snapshot.deletions === undefined
        ? null
        : {
            additions: snapshot.additions,
            deletions: snapshot.deletions,
            files: snapshot.changedFiles ?? null,
          },
  };
}

/** Approvals first, then red CI or requested changes, then running checks; else calm. */
export function deriveAttention(
  thread: AttentionThreadInput,
  approvalCount: number,
): AttentionSummary {
  const approvals = Math.max(approvalCount, thread.hasPendingApprovals ? 1 : 0);
  const pullRequest = pickAttentionPullRequest(thread.pullRequests);
  const open =
    pullRequest !== null && pullRequest.state !== "merged" && pullRequest.state !== "closed";
  const tone: AttentionTone =
    approvals > 0
      ? "decide"
      : open && (pullRequest.checks === "failing" || pullRequest.review === "changes-requested")
        ? "broken"
        : open && pullRequest.checks === "pending"
          ? "waiting"
          : "calm";
  const subject = pullRequest ? `PR #${pullRequest.number}` : thread.title || "This thread";
  const headline =
    tone === "decide"
      ? approvals > 1
        ? `${approvals} approvals waiting`
        : "Needs your approval"
      : tone === "broken"
        ? pullRequest?.checks === "failing"
          ? `${subject}: CI failing`
          : `${subject}: changes requested`
        : tone === "waiting"
          ? `${subject}: CI running`
          : pullRequest?.state === "merged"
            ? `${subject} merged`
            : pullRequest?.checks === "passing"
              ? `${subject}: CI green`
              : subject;
  return { tone, approvals, pullRequest, headline };
}

/** The card earns its pixels only when there is a decision or a PR to glance at. */
export function attentionCardVisible(summary: AttentionSummary): boolean {
  return summary.approvals > 0 || summary.pullRequest !== null;
}

export interface ZeroKeyboardInput {
  readonly enabled: boolean;
  readonly keyboardRequested: boolean;
  readonly focused: boolean;
  readonly hasContent: boolean;
  readonly voiceActive: boolean;
  readonly hasAttachments: boolean;
  readonly editingQueued: boolean;
  readonly sheetOpen: boolean;
}

/**
 * Collapse to the orb dock only when nothing typed or attached would be hidden: dictated text,
 * attachments, a queued edit or an open model sheet bring the full composer back with Send.
 */
export function resolveZeroKeyboardMode(input: ZeroKeyboardInput): "collapsed" | "full" {
  if (!input.enabled || input.keyboardRequested || input.focused) return "full";
  if (input.hasContent || input.voiceActive || input.hasAttachments) return "full";
  if (input.editingQueued || input.sheetOpen) return "full";
  return "collapsed";
}
