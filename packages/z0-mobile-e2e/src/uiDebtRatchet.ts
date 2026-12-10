// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { sourceFiles } from "./surfaceInventory.ts";

/**
 * Static UI debt that must only go down. Per-file counts are frozen in ui-debt-baseline.json;
 * a PR may lower a count (then regenerate the baseline) but never raise one or add a new file.
 */

export type DebtCounter = "hex" | "rgba" | "transparent" | "fontSizeNumeric" | "heightNumeric";

export const DEBT_COUNTERS: Readonly<Record<DebtCounter, RegExp>> = {
  hex: /["'`]#[0-9a-fA-F]{3,8}["'`]|#[0-9a-fA-F]{6}(?![0-9a-zA-Z])/g,
  rgba: /\brgba?\(/g,
  transparent: /["']transparent["']/g,
  fontSizeNumeric: /\bfontSize:\s*\d/g,
  heightNumeric: /\b(?:height|minHeight):\s*\d/g,
};

/** Generated output and true data colours. Each entry needs a reason. */
export const DEBT_ALLOWLIST: ReadonlyArray<{ readonly pattern: RegExp; readonly reason: string }> =
  [
    { pattern: /\.generated\.tsx?$/, reason: "generated file" },
    { pattern: /\/vendor\//, reason: "vendored third-party UI kit" },
    { pattern: /terminalTheme\.ts$/, reason: "ANSI terminal palette is data, not chrome" },
    { pattern: /highlight/i, reason: "syntax highlight palette is data" },
  ];

export type DebtSnapshot = Record<DebtCounter, Record<string, number>>;

export function isAllowlisted(file: string): boolean {
  return DEBT_ALLOWLIST.some((a) => a.pattern.test(file));
}

export function measureUiDebt(repoRoot: string): DebtSnapshot {
  const snap: DebtSnapshot = {
    hex: {},
    rgba: {},
    transparent: {},
    fontSizeNumeric: {},
    heightNumeric: {},
  };
  for (const file of sourceFiles(repoRoot)) {
    if (isAllowlisted(file)) continue;
    const source = NodeFS.readFileSync(NodePath.join(repoRoot, file), "utf8");
    for (const [counter, re] of Object.entries(DEBT_COUNTERS) as Array<[DebtCounter, RegExp]>) {
      const n = source.match(re)?.length ?? 0;
      if (n > 0) snap[counter][file] = n;
    }
  }
  return snap;
}

export function totals(snap: DebtSnapshot): Record<DebtCounter, number> {
  const out = {} as Record<DebtCounter, number>;
  for (const k of Object.keys(snap) as DebtCounter[]) {
    out[k] = Object.values(snap[k]).reduce((a, b) => a + b, 0);
  }
  return out;
}

/** Files whose count rose above the baseline (a missing baseline entry counts as 0). */
export function regressions(base: DebtSnapshot, now: DebtSnapshot): string[] {
  const out: string[] = [];
  for (const k of Object.keys(now) as DebtCounter[]) {
    for (const [file, n] of Object.entries(now[k])) {
      const was = base[k][file] ?? 0;
      if (n > was) out.push(`${k} ${file}: ${was} -> ${n}`);
    }
  }
  return out;
}
