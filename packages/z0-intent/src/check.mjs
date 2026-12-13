#!/usr/bin/env node
/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
// Validates INTENT_LEDGER.yaml and proves every locked invariant has a live test.
// Usage: node check.mjs [--ledger <path>] [--repo <root>] [--write-queue <path>]
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ASKED_CONFIDENCE, LEDGER_PATH, REPO_ROOT, loadLedger, validateLedger } from "./ledger.mjs";
import { verifyTestRef } from "./testRefs.mjs";

export function checkLedger(doc, repoRoot = REPO_ROOT) {
  const errors = validateLedger(doc, repoRoot);
  if (errors.length > 0) return errors;
  return doc.entries
    .filter((entry) => entry.confidence === "locked")
    .flatMap((entry) =>
      verifyTestRef(entry.invariant_test, repoRoot).map((p) => `${entry.id}: ${p}`),
    );
}

export function buildQueue(doc) {
  return doc.entries
    .filter((entry) => ASKED_CONFIDENCE.includes(entry.confidence))
    .map(({ id, pillar, confidence, current_decision, default_guess, choices, owned_paths }) => ({
      id,
      pillar,
      confidence,
      current_decision,
      default_guess,
      choices,
      owned_paths,
    }));
}

function option(args, name) {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args[at + 1];
}

function main(args) {
  const doc = loadLedger(option(args, "--ledger") ?? LEDGER_PATH);
  const errors = checkLedger(doc, option(args, "--repo") ?? REPO_ROOT);
  if (errors.length > 0) {
    console.error(`z0-intent check failed (${errors.length}):`);
    for (const error of errors) console.error(`  ${error}`);
    return 1;
  }
  const counts = {};
  for (const entry of doc.entries) counts[entry.confidence] = (counts[entry.confidence] ?? 0) + 1;
  const summary = Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(", ");
  console.log(`z0-intent check ok: ${doc.entries.length} entries (${summary})`);
  const queuePath = option(args, "--write-queue");
  if (queuePath) {
    const queue = buildQueue(doc);
    writeFileSync(queuePath, `${JSON.stringify(queue, null, 2)}\n`);
    console.log(`wrote ${queue.length} calibration queue entries to ${queuePath}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
