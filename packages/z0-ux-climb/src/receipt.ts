/**
 * Pure O15 tester-army receipt builder & coverage evaluator for z0code UX climbs.
 *
 * Ports the release-gate invariants from kvnloo/dash (`laws/release/check.py` and
 * `e2e/mbp-army/receipt.py`): every active journey in the selected scope must execute
 * with at least one passing assertion, zero failures, and zero unexplained skips.
 */

export type UxSurface = "web" | "desktop" | "mobile";
export type UxTier = "bench" | "phone" | "both";
export type JourneyStatus = "active" | "planned";

export interface UxJourneyDefinition {
  readonly id: string;
  readonly title: string;
  readonly surfaces: ReadonlyArray<UxSurface>;
  readonly tier: UxTier;
  readonly dashProvenance: string;
  readonly rubricAxes: ReadonlyArray<string>;
  readonly gate: boolean;
  readonly spec: string;
  readonly matchByFile?: boolean;
  readonly status: JourneyStatus;
}

export interface VitestAssertionResult {
  readonly fullName?: string;
  readonly title?: string;
  readonly status?: string;
}

export interface VitestFileResult {
  readonly name?: string;
  readonly assertionResults?: ReadonlyArray<VitestAssertionResult>;
}

export interface VitestJsonReport {
  readonly success?: boolean;
  readonly numTotalTests?: number;
  readonly numPassedTests?: number;
  readonly numFailedTests?: number;
  readonly numPendingTests?: number;
  readonly testResults?: ReadonlyArray<VitestFileResult>;
}

export interface JourneyCoverageSummary {
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly unexplainedSkips: number;
}

export interface UxReceipt {
  readonly schema: "z0code.ux-climb.receipt.v1";
  readonly sha: string;
  readonly dirty: boolean;
  readonly scope: UxTier | "all";
  readonly allPass: boolean;
  readonly coverage: "complete" | "incomplete";
  readonly counts: {
    readonly activeJourneys: number;
    readonly plannedJourneys: number;
    readonly tests: number;
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly unexplainedSkips: number;
  };
  readonly features: Record<string, JourneyCoverageSummary>;
  readonly runnerDigest: string;
  readonly reportSha256: string;
  readonly createdAt: string;
}

/** Filters `journeys` to the active inventory matching the requested tier scope. */
export function selectActiveJourneys(
  journeys: ReadonlyArray<UxJourneyDefinition>,
  scope: UxTier | "all" = "bench",
): ReadonlyArray<UxJourneyDefinition> {
  return journeys.filter((journey) => {
    if (journey.status !== "active") return false;
    if (scope === "all") return true;
    return journey.tier === scope || journey.tier === "both";
  });
}

function isSkippedWithExplicitReason(testName: string): boolean {
  return /\b(?:todo|reason|skip-reason)\s*[:=]/i.test(testName);
}

/**
 * Summarizes Vitest JSON assertions against the active journey inventory.
 * Tests tag their title or fullName with `[journey:<id>]` (or include `<id>`).
 */
export function summarizeVitestCoverage(
  report: VitestJsonReport,
  activeJourneys: ReadonlyArray<UxJourneyDefinition>,
): {
  readonly features: Record<string, JourneyCoverageSummary>;
  readonly coverage: "complete" | "incomplete";
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly unexplainedSkips: number;
  readonly allPass: boolean;
} {
  const mutableCounts = new Map<
    string,
    { passed: number; failed: number; skipped: number; unexplainedSkips: number }
  >();
  for (const journey of activeJourneys) {
    mutableCounts.set(journey.id, { passed: 0, failed: 0, skipped: 0, unexplainedSkips: 0 });
  }

  let tests = 0;
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let unexplainedSkips = 0;

  for (const fileResult of report.testResults ?? []) {
    const fileName = (fileResult.name ?? "").replaceAll("\\", "/");
    for (const assertion of fileResult.assertionResults ?? []) {
      const label = `${assertion.fullName ?? ""} ${assertion.title ?? ""}`.trim();
      const status = assertion.status ?? "unknown";
      tests += 1;

      if (status === "passed") passed += 1;
      else if (status === "failed") failed += 1;
      else if (status === "skipped" || status === "pending" || status === "todo") {
        skipped += 1;
        if (!isSkippedWithExplicitReason(label)) {
          unexplainedSkips += 1;
        }
      }

      for (const journey of activeJourneys) {
        const tag = `[journey:${journey.id}]`;
        const matchesFile = Boolean(journey.matchByFile) && fileName.endsWith(journey.spec);
        if (label.includes(tag) || label.includes(journey.id) || matchesFile) {
          const entry = mutableCounts.get(journey.id);
          if (!entry) continue;
          if (status === "passed") entry.passed += 1;
          else if (status === "failed") entry.failed += 1;
          else if (status === "skipped" || status === "pending" || status === "todo") {
            entry.skipped += 1;
            if (!isSkippedWithExplicitReason(label)) {
              entry.unexplainedSkips += 1;
            }
          }
        }
      }
    }
  }

  const features: Record<string, JourneyCoverageSummary> = {};
  let complete = activeJourneys.length > 0 && unexplainedSkips === 0 && failed === 0;
  for (const journey of activeJourneys) {
    const entry = mutableCounts.get(journey.id)!;
    features[journey.id] = { ...entry };
    if (entry.passed === 0 || entry.failed > 0 || entry.unexplainedSkips > 0) {
      complete = false;
    }
  }

  const allPass = failed === 0 && report.success !== false && (report.numFailedTests ?? 0) === 0;

  return {
    features,
    coverage: complete ? "complete" : "incomplete",
    tests,
    passed,
    failed,
    skipped,
    unexplainedSkips,
    allPass,
  };
}

/** Builds the complete O15-style UX hill-climb receipt for one verification run. */
export function buildUxReceipt(input: {
  readonly sha: string;
  readonly dirty: boolean;
  readonly scope: UxTier | "all";
  readonly journeys: ReadonlyArray<UxJourneyDefinition>;
  readonly report: VitestJsonReport;
  readonly runnerDigest: string;
  readonly reportSha256: string;
  readonly createdAt: string;
}): UxReceipt {
  const activeJourneys = selectActiveJourneys(input.journeys, input.scope);
  const summary = summarizeVitestCoverage(input.report, activeJourneys);
  return {
    schema: "z0code.ux-climb.receipt.v1",
    sha: input.sha,
    dirty: input.dirty,
    scope: input.scope,
    allPass: summary.allPass,
    coverage: summary.coverage,
    counts: {
      activeJourneys: activeJourneys.length,
      plannedJourneys: input.journeys.length - activeJourneys.length,
      tests: summary.tests,
      passed: summary.passed,
      failed: summary.failed,
      skipped: summary.skipped,
      unexplainedSkips: summary.unexplainedSkips,
    },
    features: summary.features,
    runnerDigest: input.runnerDigest,
    reportSha256: input.reportSha256,
    createdAt: input.createdAt,
  };
}
