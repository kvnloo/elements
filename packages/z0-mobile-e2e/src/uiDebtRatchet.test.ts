// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { measureUiDebt, regressions, type DebtSnapshot } from "./uiDebtRatchet.js";

const REPO_ROOT = NodePath.resolve(__dirname, "..", "..", "..");
const BASELINE_PATH = NodePath.join(REPO_ROOT, "packages/z0-mobile-e2e/ui-debt-baseline.json");

describe("ui debt ratchet", () => {
  it("no file gains hex/rgba/transparent/numeric fontSize/numeric height literals", () => {
    const base = JSON.parse(NodeFS.readFileSync(BASELINE_PATH, "utf8")) as {
      readonly files: DebtSnapshot;
    };
    // Lowered a count? Run `node packages/z0-mobile-e2e/bin/ui-debt --write` to re-freeze it.
    expect(regressions(base.files, measureUiDebt(REPO_ROOT))).toEqual([]);
  });
});
