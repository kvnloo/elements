// @effect-diagnostics nodeBuiltinImport:off
/* oxlint-disable t3code/namespace-node-imports -- fork-owned intent-ledger CLI (PR #205); plain node: named imports, no Effect runtime. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { buildQueue, checkLedger } from "./check.mjs";
import {
  MAX_CARD_LINES,
  canAutoLock,
  guessAccuracy,
  pillarPolicy,
  renderBatch,
  renderCard,
} from "./cards.mjs";
import { LEDGER_PATH, REPO_ROOT, loadLedger, validateLedger } from "./ledger.mjs";
import { findTests, verifyTestRef } from "./testRefs.mjs";
import { findTouched, matchesOwnedPath, renderTouched } from "./touched.mjs";

// Anything outside printable ASCII, plus the dingbat and emoji blocks, counts as an emoji here.
const NON_ASCII = /[^\x09\x0a\x20-\x7e]/;

const ledger = loadLedger();

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: "TEST-ENTRY",
    pillar: "flow",
    current_decision: "A decision.",
    evidence_refs: ["quote:the owner said so"],
    owned_paths: ["apps/mobile/src/z0/"],
    confidence: "calibrated",
    ...overrides,
  };
}

function fixtureRepo(testSource: string) {
  const root = mkdtempSync(join(tmpdir(), "z0-intent-"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "thing.test.ts"), testSource);
  return root;
}

describe("ledger check", () => {
  it("accepts the live ledger against this repo", () => {
    expect(checkLedger(ledger, REPO_ROOT)).toEqual([]);
  });

  it("covers every Dec 12 calibration and keeps locked entries on real tests", () => {
    const byId = new Map(ledger.entries.map((e: { id: string }) => [e.id, e]));
    for (const id of [
      "DESIGN-LANGUAGE",
      "FLOW-SWIPE-SETTLE",
      "FLOW-REACH-HEADER",
      "PARITY-THREAD-DOCK",
      "GLASS-POPUP-LAYERS",
      "FLOW-SHARE-IMAGE",
    ]) {
      expect(byId.get(id)).toMatchObject({ confidence: "locked" });
    }
    expect(
      ledger.entries.filter((e: { confidence: string }) => e.confidence === "locked").length,
    ).toBeGreaterThan(5);
  });

  it("fails a locked entry whose test file is missing", () => {
    const root = fixtureRepo("");
    const doc = {
      version: 1,
      entries: [entry({ confidence: "locked", invariant_test: "src/gone.test.ts::works" })],
    };
    expect(checkLedger(doc, root)).toEqual([
      "TEST-ENTRY: test file src/gone.test.ts does not exist",
    ]);
  });

  it("fails a locked entry whose test is skipped, todo, commented out or absent", () => {
    const root = fixtureRepo(
      [
        'it.skip("skipped one", () => {});',
        'test.todo("todo one");',
        '// it("commented out", () => {});',
        'it("live one", () => {});',
      ].join("\n"),
    );
    const problems = (name: string) =>
      checkLedger(
        {
          version: 1,
          entries: [entry({ confidence: "locked", invariant_test: `src/thing.test.ts::${name}` })],
        },
        root,
      );
    expect(problems("skipped one")[0]).toContain("is skipped or todo");
    expect(problems("todo one")[0]).toContain("is skipped or todo");
    expect(problems("commented out")[0]).toContain('no test titled "commented out"');
    expect(problems("never written")[0]).toContain("no test titled");
    expect(problems("live one")).toEqual([]);
  });

  it("finds titles through it.each and ignores .test( calls", () => {
    const tests = findTests(
      'it.each([["a", (1)]])("$name: each title", () => {});\nconst ok = /x/.test("not a title");\ntest("plain", () => {});',
    );
    expect(tests.map((t: { title: string }) => t.title)).toEqual(["$name: each title", "plain"]);
    expect(
      verifyTestRef("src/thing.test.ts::missing", fixtureRepo("it('x', () => {});")),
    ).toHaveLength(1);
  });

  it("rejects schema violations", () => {
    const errors = validateLedger(
      {
        version: 1,
        entries: [
          entry({ evidence_refs: [] }),
          entry({ id: "NO-TEST", confidence: "locked" }),
          entry({ id: "NO-GUESS", confidence: "guessed" }),
          entry({ id: "BAD-PATH", owned_paths: ["/abs"], evidence_refs: ["doc:missing/file.md"] }),
          entry({ id: "BAD-KIND", confidence: "sure", evidence_refs: ["hearsay:me"] }),
          entry({ id: "TEST-ENTRY" }),
        ],
      },
      REPO_ROOT,
    );
    const text = errors.join("\n");
    expect(text).toContain("evidence_refs must be a non-empty list");
    expect(text).toContain("NO-TEST: locked entries need invariant_test");
    expect(text).toContain("NO-GUESS: guessed and needs_calibration entries need default_guess");
    expect(text).toContain('doc ref "missing/file.md" does not exist');
    expect(text).toContain('owned path "/abs" must be repo-relative');
    expect(text).toContain("BAD-KIND: confidence must be");
    expect(text).toContain("TEST-ENTRY: duplicate id");
  });

  it("builds a calibration queue from guessed and needs_calibration entries only", () => {
    const queue = buildQueue(ledger);
    expect(queue.map((q: { id: string }) => q.id).sort()).toEqual(["FLOW-ZERO-KB", "GLASS-R16"]);
    expect(queue.every((q: { choices: string[] }) => q.choices.length >= 2)).toBe(true);
  });
});

describe("touched", () => {
  it("matches exact files, directory prefixes and globs", () => {
    expect(matchesOwnedPath("apps/mobile/src/z0/swipe/a.ts", "apps/mobile/src/z0/swipe/")).toBe(
      true,
    );
    expect(matchesOwnedPath("apps/mobile/src/z0/swipe/a.ts", "apps/mobile/src/z0/swipe")).toBe(
      true,
    );
    expect(matchesOwnedPath("apps/mobile/src/z0/swipes/a.ts", "apps/mobile/src/z0/swipe")).toBe(
      false,
    );
    expect(
      matchesOwnedPath(
        "apps/mobile/src/z0/glass/windowGlass.ts",
        "apps/mobile/src/z0/glass/windowGlass.ts",
      ),
    ).toBe(true);
    expect(matchesOwnedPath("apps/mobile/src/z0/a/b/c.ts", "apps/*/src/z0/**")).toBe(true);
    expect(matchesOwnedPath("apps/mobile/src/other/c.ts", "apps/*/src/z0/**")).toBe(false);
    expect(matchesOwnedPath("packages/z0-gestures/src/x.ts", "packages/z0-**")).toBe(true);
    expect(
      matchesOwnedPath("apps/mobile/a/b/Z0MotionGate.kt", "apps/mobile/**/Z0MotionGate.kt"),
    ).toBe(true);
  });

  it("lists the entries that own a changed file as a plain table", () => {
    const hits = findTouched(ledger.entries, ["apps/mobile/src/z0/glass/windowGlass.ts"]);
    const ids = hits.map((hit: { entry: { id: string } }) => hit.entry.id);
    expect(ids).toEqual(
      expect.arrayContaining(["GLASS-R3", "GLASS-R18", "GLASS-R16", "DESIGN-LANGUAGE"]),
    );
    const table = renderTouched(hits);
    expect(table.split("\n")[0]).toBe("| Entry | Pillar | Confidence | Test | Files |");
    expect(table).toContain("apps/mobile/src/z0/glass/windowGlass.ts");
    expect(NON_ASCII.test(table)).toBe(false);
    expect(renderTouched(findTouched(ledger.entries, ["README.md"]))).toBe(
      "No intent ledger entries touched.",
    );
  });
});

describe("calibration cards", () => {
  const asked = buildQueue(ledger);

  it("renders each card in six lines or fewer with no emoji", () => {
    for (const item of asked) {
      const card = renderCard(item, 1, asked.length);
      expect(card.split("\n").length).toBeLessThanOrEqual(MAX_CARD_LINES);
      expect(card).toContain(`My guess: ${item.default_guess}`);
      expect(NON_ASCII.test(card)).toBe(false);
    }
  });

  it("caps a batch at three cards", () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      entry({ id: `ASK-${i}`, confidence: "guessed", default_guess: "g", choices: ["a", "b"] }),
    );
    expect(renderBatch(many).split("\n\n")).toHaveLength(3);
  });

  it("ships a ledger and card output with zero emojis", () => {
    const sources = [
      readFileSync(LEDGER_PATH, "utf8"),
      renderBatch(ledger.entries),
      JSON.stringify(asked),
    ];
    for (const text of sources) expect(NON_ASCII.test(text)).toBe(false);
  });
});

describe("guess accuracy policy", () => {
  const log = (cards: number, accepted: number, pillar = "glass") =>
    Array.from({ length: cards }, (_, i) =>
      JSON.stringify({ pillar, id: `C-${i}`, accepted: i < accepted }),
    ).join("\n");

  it("computes accuracy per pillar", () => {
    const stats = guessAccuracy(`${log(10, 9)}\n${log(4, 1, "flow")}`);
    expect(stats.glass).toEqual({ cards: 10, accepted: 9, rate: 0.9 });
    expect(stats.flow).toEqual({ cards: 4, accepted: 1, rate: 0.25 });
  });

  it("auto-locks only at 90 percent or better over at least 10 cards", () => {
    expect(pillarPolicy(guessAccuracy(log(10, 9)).glass)).toBe("auto-lock");
    expect(pillarPolicy(guessAccuracy(log(10, 8)).glass)).toBe("batch");
    expect(pillarPolicy(guessAccuracy(log(9, 9)).glass)).toBe("ask");
  });

  it("must ask below 70 percent", () => {
    expect(pillarPolicy(guessAccuracy(log(10, 6)).glass)).toBe("ask");
    expect(pillarPolicy(guessAccuracy(log(10, 7)).glass)).toBe("batch");
    expect(pillarPolicy(undefined)).toBe("ask");
  });

  it("auto-locks a low-impact guess only after 72 hours", () => {
    const stat = guessAccuracy(log(12, 12)).glass;
    expect(canAutoLock(stat, { lowImpact: true, hoursSinceAsked: 72 })).toBe(true);
    expect(canAutoLock(stat, { lowImpact: true, hoursSinceAsked: 71 })).toBe(false);
    expect(canAutoLock(stat, { lowImpact: false, hoursSinceAsked: 100 })).toBe(false);
  });
});
