/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
// Intent ledger: load and schema-validate INTENT_LEDGER.yaml.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(PACKAGE_DIR, "..", "..");
export const LEDGER_PATH = join(PACKAGE_DIR, "INTENT_LEDGER.yaml");

const CONFIDENCE = ["locked", "calibrated", "guessed", "needs_calibration"];
export const ASKED_CONFIDENCE = ["guessed", "needs_calibration"];
const EVIDENCE_KINDS = ["commit", "pr", "issue", "doc", "quote", "calibration"];
const ID_PATTERN = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;
const TEST_REF_PATTERN = /^[^\s:][^:]*\.test\.[cm]?[jt]sx?::\S.*$/;

export function loadLedger(path = LEDGER_PATH) {
  return parse(readFileSync(path, "utf8"));
}

export function splitTestRef(ref) {
  const at = ref.indexOf("::");
  return { file: ref.slice(0, at), name: ref.slice(at + 2).trim() };
}

const isText = (value) => typeof value === "string" && value.trim().length > 0;

function validateEvidence(ref, repoRoot) {
  if (!isText(ref)) return "evidence ref must be a non-empty string";
  const colon = ref.indexOf(":");
  const kind = colon < 0 ? "" : ref.slice(0, colon);
  const value = colon < 0 ? "" : ref.slice(colon + 1).trim();
  if (!EVIDENCE_KINDS.includes(kind))
    return `evidence ref "${ref}" needs a kind: ${EVIDENCE_KINDS.join("|")}`;
  if (value.length === 0) return `evidence ref "${ref}" has no value`;
  if (kind === "commit" && !/^[0-9a-f]{7,40}$/.test(value))
    return `commit ref "${value}" is not a hex sha`;
  if ((kind === "pr" || kind === "issue") && !/^#?\d+$/.test(value))
    return `${kind} ref "${value}" is not a number`;
  if (kind === "doc") {
    const file = value.split("#")[0];
    if (!existsSync(join(repoRoot, file))) return `doc ref "${file}" does not exist`;
  }
  return null;
}

function validateOwnedPath(path) {
  if (!isText(path)) return "owned path must be a non-empty string";
  if (path.startsWith("/") || path.split("/").includes(".."))
    return `owned path "${path}" must be repo-relative`;
  return null;
}

function validateEntry(entry, repoRoot) {
  const errors = [];
  const where = isText(entry?.id) ? entry.id : "(entry without id)";
  const fail = (message) => errors.push(`${where}: ${message}`);
  if (!isText(entry?.id) || !ID_PATTERN.test(entry.id)) fail("id must match UPPER-CASE-DASH");
  if (!isText(entry?.pillar)) fail("pillar is required");
  if (!isText(entry?.current_decision)) fail("current_decision is required");
  if (
    entry?.supersedes !== undefined &&
    !(Array.isArray(entry.supersedes) && entry.supersedes.every(isText))
  ) {
    fail("supersedes must be a list of strings");
  }
  if (!Array.isArray(entry?.evidence_refs) || entry.evidence_refs.length === 0) {
    fail("evidence_refs must be a non-empty list");
  } else {
    for (const ref of entry.evidence_refs) {
      const problem = validateEvidence(ref, repoRoot);
      if (problem) fail(problem);
    }
  }
  if (!Array.isArray(entry?.owned_paths) || entry.owned_paths.length === 0) {
    fail("owned_paths must be a non-empty list");
  } else {
    for (const path of entry.owned_paths) {
      const problem = validateOwnedPath(path);
      if (problem) fail(problem);
    }
  }
  if (!CONFIDENCE.includes(entry?.confidence)) fail(`confidence must be ${CONFIDENCE.join("|")}`);
  if (entry?.confidence === "locked") {
    if (!isText(entry.invariant_test) || !TEST_REF_PATTERN.test(entry.invariant_test)) {
      fail("locked entries need invariant_test as <path>.test.<ext>::<test name>");
    }
  } else if (entry?.invariant_test !== undefined) {
    fail("invariant_test is only valid on locked entries; use target_invariant_test");
  }
  if (entry?.target_invariant_test !== undefined) {
    if (entry.confidence === "locked")
      fail("locked entries use invariant_test, not target_invariant_test");
    else if (
      !isText(entry.target_invariant_test) ||
      !TEST_REF_PATTERN.test(entry.target_invariant_test)
    ) {
      fail("target_invariant_test must be <path>.test.<ext>::<test name>");
    }
  }
  if (ASKED_CONFIDENCE.includes(entry?.confidence)) {
    if (!isText(entry.default_guess))
      fail("guessed and needs_calibration entries need default_guess");
    if (!Array.isArray(entry.choices) || entry.choices.length < 2 || !entry.choices.every(isText)) {
      fail("guessed and needs_calibration entries need at least two choices");
    }
  }
  return errors;
}

/** Returns a list of human-readable problems; empty means the ledger is valid. */
export function validateLedger(doc, repoRoot = REPO_ROOT) {
  if (!doc || doc.version !== 1 || !Array.isArray(doc.entries) || doc.entries.length === 0) {
    return ["ledger must be a map with version: 1 and a non-empty entries list"];
  }
  const errors = doc.entries.flatMap((entry) => validateEntry(entry, repoRoot));
  const seen = new Set();
  for (const entry of doc.entries) {
    if (seen.has(entry?.id)) errors.push(`${entry.id}: duplicate id`);
    seen.add(entry?.id);
  }
  return errors;
}
