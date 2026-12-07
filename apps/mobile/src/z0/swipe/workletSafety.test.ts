import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

const Z0_ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const JS_ONLY_THEME_HELPERS = [
  "themeColorWithAlpha",
  "flattenThemeColor",
  "themeColorWithContrast",
  "colorWithAlphaHex",
] as const;

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.includes(".test.") &&
      !entry.name.includes(".node-test.")
    ) {
      results.push(full);
    }
  }
  return results;
}

function extractWorkletHookBodies(source: string): string[] {
  const bodies: string[] = [];
  const hookPattern = /\b(?:useAnimatedStyle|useDerivedValue)\s*\(/g;
  for (const match of source.matchAll(hookPattern)) {
    const start = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let i = start;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      i += 1;
    }
    bodies.push(source.slice(start, Math.max(start, i - 1)));
  }
  return bodies;
}

describe("z0 Reanimated worklet safety", () => {
  it("never calls JS-only theme color helpers synchronously inside useAnimatedStyle/useDerivedValue", () => {
    const violations: string[] = [];
    for (const file of collectSourceFiles(Z0_ROOT)) {
      const source = NodeFS.readFileSync(file, "utf8");
      const rel = NodePath.relative(Z0_ROOT, file);
      for (const body of extractWorkletHookBodies(source)) {
        for (const helper of JS_ONLY_THEME_HELPERS) {
          if (new RegExp(`\\b${helper}\\s*\\(`).test(body)) {
            violations.push(`${rel} calls ${helper}() inside a Reanimated worklet hook`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
