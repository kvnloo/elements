#!/usr/bin/env node
/** Tier-1 Full-App UX Hill-Climb Runner & O15 Receipt Emitter. */

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import { buildUxReceipt, selectActiveJourneys } from "../src/receipt.ts";
import { decideClimbVerdict, formatDecisionTsvRow, scoreUxBenchMetrics } from "../src/score.ts";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const pkgRoot = NodePath.resolve(here, "..");
const repoRoot = NodePath.resolve(pkgRoot, "..", "..");

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith("--")) continue;
    const eq = key.indexOf("=");
    if (eq !== -1) {
      args.set(key.slice(2, eq), key.slice(eq + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args.set(key.slice(2), next);
        i += 1;
      } else {
        args.set(key.slice(2), "true");
      }
    }
  }
  return args;
}

function sha256(bytesOrText) {
  return NodeCrypto.createHash("sha256").update(bytesOrText).digest("hex");
}

function computeRunnerDigest() {
  const tracked = [
    NodePath.join(pkgRoot, "journeys.json"),
    NodePath.join(pkgRoot, "src/receipt.ts"),
    NodePath.join(pkgRoot, "src/score.ts"),
    NodePath.join(pkgRoot, "bin/ux-climb.mjs"),
  ];
  const hash = NodeCrypto.createHash("sha256");
  for (const filePath of tracked) {
    hash.update(NodePath.relative(repoRoot, filePath));
    hash.update("\0");
    hash.update(NodeFS.readFileSync(filePath));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function gitStdout(gitArgs) {
  try {
    return NodeChildProcess.execFileSync("git", ["-C", repoRoot, ...gitArgs], {
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

function main() {
  const args = parseArgs(NodeProcess.argv.slice(2));
  const journeysPath = NodePath.resolve(
    repoRoot,
    args.get("journeys") ?? "packages/z0-ux-climb/journeys.json",
  );
  const reportArg = args.get("report");
  if (!reportArg) {
    console.error(
      "Usage: ux-climb.mjs --report <vitest-report.json> [--metrics <ux-metrics.json>]",
    );
    NodeProcess.exit(2);
  }
  const reportPath = NodePath.resolve(reportArg);
  const metricsArg = args.get("metrics");
  const baselineArg = args.get("baseline");
  const outDir = NodePath.resolve(args.get("out") ?? NodePath.join(repoRoot, ".ux-climb-receipts"));
  const scope = args.get("scope") ?? "bench";
  const aaSigma = Number(args.get("aa-sigma") ?? "0.75");

  const journeys = JSON.parse(NodeFS.readFileSync(journeysPath, "utf8"));
  const reportRaw = NodeFS.readFileSync(reportPath);
  const report = JSON.parse(reportRaw.toString("utf8"));

  const sha = gitStdout(["rev-parse", "HEAD"]) || "unknown";
  const dirty = gitStdout(["status", "--porcelain", "--untracked-files=no"]).length > 0;

  const receipt = buildUxReceipt({
    sha,
    dirty,
    scope,
    journeys,
    report,
    runnerDigest: computeRunnerDigest(),
    reportSha256: sha256(reportRaw),
    createdAt: new Date().toISOString(),
  });

  let scorecard = null;
  let decision = null;

  if (metricsArg) {
    const metrics = JSON.parse(NodeFS.readFileSync(NodePath.resolve(metricsArg), "utf8"));
    scorecard = scoreUxBenchMetrics(metrics);
    const baseline = baselineArg
      ? JSON.parse(NodeFS.readFileSync(NodePath.resolve(baselineArg), "utf8"))
      : { a1Bench: 0, a2Bench: 0, compositeBench: 0, gatedReasons: [] };
    decision = decideClimbVerdict({
      baseline,
      candidate: scorecard,
      aaSigma,
      receipt,
    });
  }

  NodeFS.mkdirSync(outDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(outDir, "ux-receipt.json"),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  if (scorecard) {
    NodeFS.writeFileSync(
      NodePath.join(outDir, "ux-scorecard.json"),
      JSON.stringify({ scorecard, decision }, null, 2) + "\n",
    );
  }

  const tsvArg = args.get("tsv");
  if (tsvArg && scorecard && decision) {
    const baselineScore = baselineArg
      ? JSON.parse(NodeFS.readFileSync(NodePath.resolve(baselineArg), "utf8")).compositeBench
      : 0;
    const activeCount = selectActiveJourneys(journeys, scope).length;
    const row = formatDecisionTsvRow({
      id: args.get("id") ?? `ux-${Date.now()}`,
      climb: "z0code-ux-tier1",
      target: args.get("target") ?? "web+desktop+ux-bench",
      hypothesis: args.get("hypothesis") ?? "Tier-1 UX climb round",
      change: args.get("change") ?? `sha:${sha.slice(0, 8)}`,
      before: baselineScore,
      after: scorecard.compositeBench,
      delta: decision.delta,
      tests: `${receipt.counts.passed}/${receipt.counts.tests} (active:${activeCount})`,
      rubricScore: `A1=${scorecard.a1Bench} A2=${scorecard.a2Bench} C_bench=${scorecard.compositeBench}`,
      verdict: decision.verdict,
      roundId: args.get("round-id") ?? "tier1-bench",
      kind: "KEEP-check",
      judgeRef: "tier1-deterministic",
      evidenceRef: NodePath.join(outDir, "ux-receipt.json"),
      workId: args.get("work-id") ?? "feat/z0-ux-hillclimb",
    });
    NodeFS.appendFileSync(NodePath.resolve(tsvArg), row + "\n");
  }

  process.stdout.write(JSON.stringify({ receipt, scorecard, decision }, null, 2) + "\n");

  if (!receipt.allPass || receipt.coverage !== "complete" || decision?.verdict === "GATED") {
    NodeProcess.exit(1);
  }
}

main();
