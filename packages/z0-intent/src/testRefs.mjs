/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
// Finds `it`/`test` titles in a test file and reports whether each one is skipped.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitTestRef } from "./ledger.mjs";

const CALL = /(?<![.\w])(it|test)((?:\.[A-Za-z]+)*)\s*\(/g;
const TAGGED_EACH = /\b(?:it|test)(?:\.[A-Za-z]+)*\.each\s*`/;

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function readString(source, start) {
  const quote = source[start];
  if (!`"'\``.includes(quote)) return null;
  let value = "";
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      value += source[index + 1];
      index += 1;
    } else if (source[index] === quote) {
      return { value, end: index + 1 };
    } else {
      value += source[index];
    }
  }
  return null;
}

function skipBalanced(source, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (`"'\``.includes(char)) {
      const text = readString(source, index);
      if (!text) return source.length;
      index = text.end - 1;
    } else if (char === "(") depth += 1;
    else if (char === ")" && (depth -= 1) === 0) return index + 1;
  }
  return source.length;
}

function skipSpace(source, index) {
  let next = index;
  while (/\s/.test(source[next] ?? "")) next += 1;
  return next;
}

/** Returns [{ title, skipped }] for every `it`/`test` call with a literal title. */
export function findTests(rawSource) {
  const source = stripComments(rawSource);
  const found = [];
  for (const match of source.matchAll(CALL)) {
    const modifiers = match[2].split(".").filter(Boolean);
    let cursor = match.index + match[0].length;
    if (modifiers.includes("each")) {
      cursor = skipSpace(source, skipBalanced(source, cursor - 1));
      if (source[cursor] !== "(") continue;
      cursor += 1;
    }
    const title = readString(source, skipSpace(source, cursor));
    if (!title) continue;
    found.push({
      title: title.value.trim(),
      skipped: modifiers.some((m) => m === "skip" || m === "todo"),
    });
  }
  return found;
}

/** Problems for one `path::test name` reference; empty means a live, non-skipped test exists. */
export function verifyTestRef(ref, repoRoot) {
  const { file, name } = splitTestRef(ref);
  const absolute = join(repoRoot, file);
  if (!existsSync(absolute)) return [`test file ${file} does not exist`];
  const source = readFileSync(absolute, "utf8");
  if (TAGGED_EACH.test(stripComments(source)) && !findTests(source).some((t) => t.title === name)) {
    return [`${file}: tagged-template it.each is not supported; use it.each([...])("title", fn)`];
  }
  const matches = findTests(source).filter((test) => test.title === name);
  if (matches.length === 0) return [`${file} has no test titled "${name}"`];
  if (matches.every((test) => test.skipped)) return [`${file} test "${name}" is skipped or todo`];
  return [];
}
