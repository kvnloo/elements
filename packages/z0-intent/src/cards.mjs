#!/usr/bin/env node
/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
// Guess-first calibration cards (6 lines or fewer) and per-pillar guess accuracy.
// Usage: node cards.mjs [--ledger <path>] [--max <n>] [--log <calibration.jsonl>]
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { ASKED_CONFIDENCE, LEDGER_PATH, loadLedger } from "./ledger.mjs";

export const MAX_CARD_LINES = 6;
const MAX_CARDS_PER_BATCH = 3;
const AUTO_LOCK_RATE = 0.9;
const ASK_BELOW_RATE = 0.7;
const MIN_CARDS = 10;
const AUTO_LOCK_AFTER_HOURS = 72;

const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();

export function renderCard(entry, position, total) {
  const letters = entry.choices.map(
    (choice, index) => `${String.fromCharCode(65 + index)}) ${oneLine(choice)}`,
  );
  const lines = [
    `Card ${position}/${total}: ${entry.id} (${entry.pillar}, ${entry.confidence})`,
    `Decision: ${oneLine(entry.current_decision)}`,
    `My guess: ${oneLine(entry.default_guess)}`,
    `Choices: ${letters.join("  ")}`,
    `Touches: ${entry.owned_paths.slice(0, 2).join(", ")}`,
    'Reply with a letter, or "keep" to accept my guess.',
  ];
  return lines.slice(0, MAX_CARD_LINES).join("\n");
}

export function renderBatch(entries, max = MAX_CARDS_PER_BATCH) {
  const asked = entries
    .filter((entry) => ASKED_CONFIDENCE.includes(entry.confidence))
    .slice(0, max);
  return asked.map((entry, index) => renderCard(entry, index + 1, asked.length)).join("\n\n");
}

/** Reads JSONL lines of { pillar, id, accepted } and returns { pillar: { cards, accepted, rate } }. */
export function guessAccuracy(jsonl) {
  const stats = {};
  for (const line of jsonl.split("\n").filter((l) => l.trim().length > 0)) {
    const { pillar, accepted } = JSON.parse(line);
    const stat = (stats[pillar] ??= { cards: 0, accepted: 0, rate: 0 });
    stat.cards += 1;
    if (accepted === true) stat.accepted += 1;
    stat.rate = stat.accepted / stat.cards;
  }
  return stats;
}

/** "auto-lock" at 90%+ over 10+ cards, "ask" below 70% or with too little data, else "batch". */
export function pillarPolicy(stat) {
  if (!stat || stat.cards < MIN_CARDS) return "ask";
  if (stat.rate >= AUTO_LOCK_RATE) return "auto-lock";
  if (stat.rate < ASK_BELOW_RATE) return "ask";
  return "batch";
}

/** Only a low-impact guess in an auto-lock pillar locks itself, and only 72h after it was asked. */
export function canAutoLock(stat, { lowImpact, hoursSinceAsked }) {
  return (
    pillarPolicy(stat) === "auto-lock" &&
    lowImpact === true &&
    hoursSinceAsked >= AUTO_LOCK_AFTER_HOURS
  );
}

function renderAccuracy(stats) {
  const rows = Object.entries(stats).map(
    ([pillar, stat]) =>
      `| ${pillar} | ${stat.cards} | ${Math.round(stat.rate * 100)}% | ${pillarPolicy(stat)} |`,
  );
  return ["| Pillar | Cards | Accuracy | Policy |", "| --- | --- | --- | --- |", ...rows].join(
    "\n",
  );
}

function main(args) {
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const log = value("--log");
  if (log) {
    console.log(renderAccuracy(guessAccuracy(readFileSync(log, "utf8"))));
    return 0;
  }
  const doc = loadLedger(value("--ledger") ?? LEDGER_PATH);
  const batch = renderBatch(doc.entries, Number(value("--max") ?? MAX_CARDS_PER_BATCH));
  console.log(batch.length > 0 ? batch : "No guessed or needs_calibration entries.");
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
