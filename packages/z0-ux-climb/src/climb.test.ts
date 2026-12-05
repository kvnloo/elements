import { describe, expect, it } from "vite-plus/test";

import journeys from "../journeys.json" with { type: "json" };
import { buildUxReceipt, selectActiveJourneys, type UxJourneyDefinition } from "./receipt.ts";
import { decideClimbVerdict, formatDecisionTsvRow, scoreUxBenchMetrics } from "./score.ts";

const typedJourneys = journeys as ReadonlyArray<UxJourneyDefinition>;

describe("z0-ux-climb O15 receipt & scorer", () => {
  it("achieves complete coverage only when every active journey passes without unexplained skips", () => {
    const active = selectActiveJourneys(typedJourneys, "bench");
    expect(active.length).toBeGreaterThanOrEqual(6);

    const passingReport = {
      success: true,
      numFailedTests: 0,
      testResults: [
        {
          name: "fullAppUx.browser.test.tsx",
          assertionResults: active.map((journey) => ({
            fullName: `[journey:${journey.id}] ${journey.title}`,
            title: journey.id,
            status: "passed",
          })),
        },
      ],
    };

    const completeReceipt = buildUxReceipt({
      sha: "abc123",
      dirty: false,
      scope: "bench",
      journeys: typedJourneys,
      report: passingReport,
      runnerDigest: "digest-1",
      reportSha256: "report-1",
      createdAt: "2026-12-05T18:00:00.000Z",
    });

    expect(completeReceipt.allPass).toBe(true);
    expect(completeReceipt.coverage).toBe("complete");
    expect(completeReceipt.counts.activeJourneys).toBe(active.length);

    const missingOneReport = {
      ...passingReport,
      testResults: [
        {
          name: "partial",
          assertionResults: passingReport.testResults[0]!.assertionResults.slice(1),
        },
      ],
    };
    const incompleteReceipt = buildUxReceipt({
      sha: "abc123",
      dirty: false,
      scope: "bench",
      journeys: typedJourneys,
      report: missingOneReport,
      runnerDigest: "digest-1",
      reportSha256: "report-2",
      createdAt: "2026-12-05T18:00:00.000Z",
    });
    expect(incompleteReceipt.coverage).toBe("incomplete");

    const unexplainedSkipReport = {
      success: true,
      numFailedTests: 0,
      testResults: [
        {
          name: "skipped",
          assertionResults: [
            ...passingReport.testResults[0]!.assertionResults,
            { fullName: "extra skipped test", title: "extra", status: "skipped" },
          ],
        },
      ],
    };
    const skipReceipt = buildUxReceipt({
      sha: "abc123",
      dirty: false,
      scope: "bench",
      journeys: typedJourneys,
      report: unexplainedSkipReport,
      runnerDigest: "digest-1",
      reportSha256: "report-3",
      createdAt: "2026-12-05T18:00:00.000Z",
    });
    expect(skipReceipt.coverage).toBe("incomplete");
    expect(skipReceipt.counts.unexplainedSkips).toBe(1);
  });

  it("enforces noise floor, zero regressions, and hard UX gates in decideClimbVerdict", () => {
    const baseline = scoreUxBenchMetrics({
      totalInteractiveTargets: 20,
      hitTargetsPassing: 18,
      overlapPairs: 0,
      contrastCheckedNodes: 20,
      contrastPassingNodes: 19,
      minContrastRatio: 4.5,
      tapLatencyP95Ms: 95,
      frameBudgetP99Ms: 12.5,
      a29DomDeltaAfter20Cycles: 1,
      rootRemounted: false,
    });

    const candidateBetter = scoreUxBenchMetrics({
      totalInteractiveTargets: 20,
      hitTargetsPassing: 20,
      overlapPairs: 0,
      contrastCheckedNodes: 20,
      contrastPassingNodes: 20,
      minContrastRatio: 5.1,
      tapLatencyP95Ms: 32,
      frameBudgetP99Ms: 8.1,
      a29DomDeltaAfter20Cycles: 0,
      rootRemounted: false,
    });

    expect(candidateBetter.compositeBench).toBeGreaterThan(baseline.compositeBench);
    expect(
      decideClimbVerdict({
        baseline,
        candidate: candidateBetter,
        aaSigma: 0.75,
        receipt: { coverage: "complete", allPass: true },
      }).verdict,
    ).toBe("KEEP(bench)");

    // Gated when contrast falls below 4.5
    const candidateBadContrast = scoreUxBenchMetrics({
      totalInteractiveTargets: 20,
      hitTargetsPassing: 20,
      overlapPairs: 0,
      contrastCheckedNodes: 20,
      contrastPassingNodes: 19,
      minContrastRatio: 3.8,
      tapLatencyP95Ms: 30,
      frameBudgetP99Ms: 8.0,
      a29DomDeltaAfter20Cycles: 0,
      rootRemounted: false,
    });
    const gatedDecision = decideClimbVerdict({
      baseline,
      candidate: candidateBadContrast,
      aaSigma: 0.75,
      receipt: { coverage: "complete", allPass: true },
    });
    expect(gatedDecision.verdict).toBe("GATED");
    expect(gatedDecision.reasons[0]).toContain("contrast-below-4.5");

    // Gated when coverage is incomplete even if candidate scores high
    const incompleteDecision = decideClimbVerdict({
      baseline,
      candidate: candidateBetter,
      aaSigma: 0.75,
      receipt: { coverage: "incomplete", allPass: true },
    });
    expect(incompleteDecision.verdict).toBe("GATED");

    // Discard when A1 regresses sharply even if A2 improved
    const regressedA1 = {
      a1Bench: baseline.a1Bench - 3.5,
      a2Bench: 100,
      compositeBench: baseline.compositeBench + 5,
      gatedReasons: [],
    };
    const regressedDecision = decideClimbVerdict({
      baseline,
      candidate: regressedA1,
      aaSigma: 0.75,
      receipt: { coverage: "complete", allPass: true },
    });
    expect(regressedDecision.verdict).toBe("DISCARD");

    const row = formatDecisionTsvRow({
      id: "ux-1",
      climb: "z0code-ux-tier1",
      target: "web+ux",
      hypothesis: "Pin dock + topology improve UX",
      change: "feat/z0-ux-hillclimb",
      before: baseline.compositeBench,
      after: candidateBetter.compositeBench,
      delta: candidateBetter.compositeBench - baseline.compositeBench,
      tests: "7/7",
      rubricScore: "A1=100 A2=100",
      verdict: "KEEP(bench)",
      roundId: "r1",
      kind: "KEEP-check",
      judgeRef: "tier1",
      evidenceRef: "ux-receipt.json",
      workId: "feat/z0-ux-hillclimb",
    });
    expect(row.split("\t")).toHaveLength(19);
  });
});
