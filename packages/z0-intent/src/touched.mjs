#!/usr/bin/env node
/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
// Lists the ledger entries whose owned_paths cover a set of changed files.
// Usage: node touched.mjs --base <ref> | --files <path...> [--ledger <path>]
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { LEDGER_PATH, REPO_ROOT, loadLedger } from "./ledger.mjs";

function toRegExp(pattern) {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*" && pattern[index + 1] === "*") {
      source += ".*";
      index += pattern[index + 2] === "/" ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/** A path matches an exact file, a directory prefix, or a glob with * and **. */
export function matchesOwnedPath(file, pattern) {
  if (pattern.includes("*")) return toRegExp(pattern).test(file);
  const dir = pattern.endsWith("/") ? pattern : `${pattern}/`;
  return file === pattern || file.startsWith(dir);
}

export function findTouched(entries, files) {
  return entries
    .map((entry) => ({
      entry,
      files: files.filter((file) =>
        entry.owned_paths.some((pattern) => matchesOwnedPath(file, pattern)),
      ),
    }))
    .filter((hit) => hit.files.length > 0);
}

export function renderTouched(hits) {
  if (hits.length === 0) return "No intent ledger entries touched.";
  const lines = [
    "| Entry | Pillar | Confidence | Test | Files |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const { entry, files } of hits) {
    const test = entry.invariant_test ?? entry.target_invariant_test ?? "none";
    lines.push(
      `| ${entry.id} | ${entry.pillar} | ${entry.confidence} | ${test} | ${files.join(", ")} |`,
    );
  }
  return lines.join("\n");
}

function changedSince(base) {
  const out = execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  return out.split("\n").filter(Boolean);
}

function main(args) {
  const baseAt = args.indexOf("--base");
  const filesAt = args.indexOf("--files");
  const ledgerAt = args.indexOf("--ledger");
  if (baseAt < 0 === filesAt < 0) {
    console.error("usage: touched.mjs --base <ref> | --files <path...> [--ledger <path>]");
    return 2;
  }
  const files =
    baseAt >= 0
      ? changedSince(args[baseAt + 1])
      : args
          .slice(filesAt + 1)
          .filter((arg, index, rest) => !arg.startsWith("--") && !(rest[index - 1] === "--ledger"));
  const doc = loadLedger(ledgerAt >= 0 ? args[ledgerAt + 1] : LEDGER_PATH);
  console.log(renderTouched(findTouched(doc.entries, files)));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = main(process.argv.slice(2));
