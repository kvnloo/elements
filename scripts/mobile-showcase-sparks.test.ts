// @effect-diagnostics nodeBuiltinImport:off globalDate:off - verifies the host-side fixture files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { SparkItem } from "@t3tools/contracts";
import { Schema } from "effect";

import {
  buildShowcaseSparkLines,
  SHOWCASE_SPARKS,
  seedShowcaseSparks,
} from "./mobile-showcase-sparks.ts";

const NOW = Date.parse("2026-12-11T12:00:00Z");

it("seeds Recent Sparks so Home never shows the empty 'Connect your history' state", () => {
  const lines = buildShowcaseSparkLines(NOW);
  assert.isAtLeast(lines.length, 3);
  const decode = Schema.decodeUnknownSync(SparkItem);
  for (const line of lines) assert.ok(decode(JSON.parse(line)));
});

it("seeds markdown-bearing sparks so the Home card sanitizer is exercised (R32 P0-2)", () => {
  const markdown = /[*`#>_~]|\]\(|!\[|^\s*(?:[-*]|\d+\.)\s/m;
  for (const spark of SHOWCASE_SPARKS) {
    assert.ok(markdown.test(spark.title) || markdown.test(spark.snippet), spark.id);
  }
});

it("writes <baseDir>/sparks/captured.jsonl with one JSON object per line", async () => {
  const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "showcase-sparks-"));
  try {
    const file = await seedShowcaseSparks(baseDir, NOW);
    assert.strictEqual(file, NodePath.join(baseDir, "sparks", "captured.jsonl"));
    const rows = NodeFS.readFileSync(file, "utf8").trim().split("\n");
    assert.strictEqual(rows.length, SHOWCASE_SPARKS.length);
    for (const row of rows) assert.ok(JSON.parse(row).id);
  } finally {
    NodeFS.rmSync(baseDir, { recursive: true, force: true });
  }
});
