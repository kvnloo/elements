/**
 * Deterministic Tier-1 UX hill-climb scorecard & KEEP/DISCARD/GATED arbiter.
 * Aligns browser A1/A2 sub-proxies with `app-hillclimb/CLIMB-RUBRIC.md`.
 */

import type { UxReceipt } from "./receipt.ts";

export interface UxBenchMetrics {
  readonly totalInteractiveTargets: number;
  readonly hitTargetsPassing: number;
  readonly overlapPairs: number;
  readonly contrastCheckedNodes: number;
  readonly contrastPassingNodes: number;
  readonly minContrastRatio: number;
  readonly tapLatencyP95Ms: number;
  readonly frameBudgetP99Ms: number;
  readonly a29DomDeltaAfter20Cycles: number;
  readonly rootRemounted: boolean;
}

export interface UxBenchScorecard {
  readonly a1Bench: number;
  readonly a2Bench: number;
  readonly compositeBench: number;
  readonly gatedReasons: ReadonlyArray<string>;
}

export type ClimbVerdict = "KEEP(bench)" | "DISCARD" | "GATED";

export interface ClimbDecision {
  readonly verdict: ClimbVerdict;
  readonly delta: number;
  readonly requiredDelta: number;
  readonly reasons: ReadonlyArray<string>;
}

function clamp100(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function scoreLatencyTarget(ms: number, idealMs: number, hardMaxMs: number): number {
  if (!Number.isFinite(ms)) return 0;
  if (ms <= idealMs) return 100;
  if (ms >= hardMaxMs) return 0;
  return 100 * (1 - (ms - idealMs) / (hardMaxMs - idealMs));
}

/** Computes deterministic A1_bench, A2_bench, composite score, and any hard gate failures. */
export function scoreUxBenchMetrics(metrics: UxBenchMetrics): UxBenchScorecard {
  const gatedReasons: string[] = [];

  if (metrics.totalInteractiveTargets <= 0) {
    gatedReasons.push("hit-targets-unmeasured");
  }
  const hitTargetFail = metrics.totalInteractiveTargets - metrics.hitTargetsPassing;
  if (hitTargetFail > 0) {
    gatedReasons.push(`hit-targets-below-44px:${hitTargetFail}`);
  }
  if (metrics.overlapPairs > 0) {
    gatedReasons.push(`interactive-overlap-pairs:${metrics.overlapPairs}`);
  }
  if (metrics.contrastCheckedNodes <= 0) {
    gatedReasons.push("contrast-unmeasured");
  } else if (metrics.minContrastRatio < 4.5) {
    gatedReasons.push(`contrast-below-4.5:${metrics.minContrastRatio.toFixed(2)}`);
  }
  if (metrics.tapLatencyP95Ms > 300) {
    gatedReasons.push(`tap-latency-p95-gt-300ms:${metrics.tapLatencyP95Ms.toFixed(1)}`);
  }
  if (metrics.frameBudgetP99Ms > 16.7) {
    gatedReasons.push(`frame-p99-gt-16.7ms:${metrics.frameBudgetP99Ms.toFixed(1)}`);
  }
  if (metrics.a29DomDeltaAfter20Cycles > 5) {
    gatedReasons.push(`a29-dom-accumulation:${metrics.a29DomDeltaAfter20Cycles}`);
  }
  if (metrics.rootRemounted) {
    gatedReasons.push("root-pin-remounted");
  }

  const hitRate =
    metrics.totalInteractiveTargets > 0
      ? (metrics.hitTargetsPassing / metrics.totalInteractiveTargets) * 100
      : 0;
  const overlapScore = metrics.overlapPairs === 0 ? 100 : 0;
  const contrastRate =
    metrics.contrastCheckedNodes > 0
      ? (metrics.contrastPassingNodes / metrics.contrastCheckedNodes) * 100
      : 0;
  const tapScore = scoreLatencyTarget(metrics.tapLatencyP95Ms, 60, 300);
  const a29Score =
    metrics.a29DomDeltaAfter20Cycles <= 0
      ? 100
      : metrics.a29DomDeltaAfter20Cycles <= 5
        ? 100 - metrics.a29DomDeltaAfter20Cycles * 4
        : 0;
  const rootScore = metrics.rootRemounted ? 0 : 100;

  // Weighted A1 proxy (matches CLIMB-RUBRIC A1 priorities: tap safety, zero overlap, contrast, responsiveness, stability)
  const a1Bench = clamp100(
    hitRate * 0.25 +
      overlapScore * 0.15 +
      contrastRate * 0.2 +
      tapScore * 0.2 +
      a29Score * 0.1 +
      rootScore * 0.1,
  );

  // Weighted A2 proxy (120Hz = 8.3ms target, 60Hz = 16.7ms hard ceiling)
  const frameScore = scoreLatencyTarget(metrics.frameBudgetP99Ms, 8.3, 16.7);
  const a2Bench = clamp100(frameScore);

  // Normalized Tier-1 composite (2:1 weighting matches CLIMB-RUBRIC A1=20 vs A2=10)
  const compositeBench = clamp100((a1Bench * 20 + a2Bench * 10) / 30);

  return {
    a1Bench,
    a2Bench,
    compositeBench,
    gatedReasons,
  };
}

/**
 * Applies CLIMB-RUBRIC.md Keep/Discard/Gate decision rule:
 * - GATED if receipt incomplete, tests failed, or hard UX gates fail
 * - KEEP(bench) if delta >= max(1.5, 2 * aaSigma) and no sub-axis regresses > 2.0
 * - DISCARD otherwise
 */
export function decideClimbVerdict(input: {
  readonly baseline: UxBenchScorecard;
  readonly candidate: UxBenchScorecard;
  readonly aaSigma: number;
  readonly receipt: Pick<UxReceipt, "coverage" | "allPass">;
}): ClimbDecision {
  const reasons = [...input.candidate.gatedReasons];
  if (input.receipt.coverage !== "complete") {
    reasons.push(`receipt-coverage:${input.receipt.coverage}`);
  }
  if (!input.receipt.allPass) {
    reasons.push("receipt-tests-failed");
  }

  const delta =
    Math.round((input.candidate.compositeBench - input.baseline.compositeBench) * 10) / 10;
  const requiredDelta = Math.max(1.5, Math.round(2 * input.aaSigma * 10) / 10);

  if (reasons.length > 0) {
    return { verdict: "GATED", delta, requiredDelta, reasons };
  }

  if (input.candidate.a1Bench < input.baseline.a1Bench - 2.0) {
    reasons.push(`a1-regressed:${(input.candidate.a1Bench - input.baseline.a1Bench).toFixed(1)}`);
  }
  if (input.candidate.a2Bench < input.baseline.a2Bench - 2.0) {
    reasons.push(`a2-regressed:${(input.candidate.a2Bench - input.baseline.a2Bench).toFixed(1)}`);
  }
  if (reasons.length > 0) {
    return { verdict: "DISCARD", delta, requiredDelta, reasons };
  }

  if (delta >= requiredDelta) {
    return { verdict: "KEEP(bench)", delta, requiredDelta, reasons: ["clears-noise-floor"] };
  }

  return {
    verdict: "DISCARD",
    delta,
    requiredDelta,
    reasons: [`delta-below-threshold:${delta.toFixed(1)}<${requiredDelta.toFixed(1)}`],
  };
}

function sanitizeCell(value: string): string {
  return value.replace(/[\t\r\n]+/g, " ").trim();
}

/** Formats a single tab-separated row matching `app-hillclimb/decision.tsv` columns. */
export function formatDecisionTsvRow(entry: {
  readonly id: string;
  readonly climb: string;
  readonly target: string;
  readonly hypothesis: string;
  readonly change: string;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
  readonly tests: string;
  readonly rubricScore: string;
  readonly verdict: ClimbVerdict;
  readonly tokens?: string;
  readonly vmHours?: string;
  readonly roundId: string;
  readonly kind: string;
  readonly ownerMin?: string;
  readonly judgeRef: string;
  readonly evidenceRef: string;
  readonly workId: string;
}): string {
  return [
    entry.id,
    entry.climb,
    entry.target,
    entry.hypothesis,
    entry.change,
    entry.before.toFixed(1),
    entry.after.toFixed(1),
    (entry.delta >= 0 ? "+" : "") + entry.delta.toFixed(1),
    entry.tests,
    entry.rubricScore,
    entry.verdict,
    entry.tokens ?? "0",
    entry.vmHours ?? "0",
    entry.roundId,
    entry.kind,
    entry.ownerMin ?? "0",
    entry.judgeRef,
    entry.evidenceRef,
    entry.workId,
  ]
    .map((cell) => sanitizeCell(String(cell)))
    .join("\t");
}
