// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { CALL_SITE_ALLOWLIST, judgeAllCallSites, judgeSource } from "./overlayCallSites.js";
import type { SurfaceManifest } from "./surfaceInventory.js";

const REPO_ROOT = NodePath.resolve(__dirname, "..", "..", "..");
const manifest = JSON.parse(
  NodeFS.readFileSync(NodePath.join(REPO_ROOT, "packages/z0-mobile-e2e/surfaces.json"), "utf8"),
) as SurfaceManifest;

describe("overlay call sites", () => {
  const verdicts = judgeAllCallSites(REPO_ROOT, manifest);

  it("judges every non-route, non-state surface in surfaces.json", () => {
    const expected = manifest.surfaces.filter((s) => s.kind !== "route" && s.kind !== "state");
    expect(verdicts.map((v) => v.id)).toEqual(expected.map((s) => s.id));
  });

  it("renders every overlay through the themed primitive with no local colour override", () => {
    expect(verdicts.filter((v) => !v.ok).map((v) => `${v.id} (${v.file}): ${v.why}`)).toEqual([]);
  });

  it("fails a themed call site that overrides the surface (fixtures)", () => {
    const s = { id: "x", kind: "menu", file: "apps/mobile/src/F.tsx", line: 1, reach: {} } as const;
    const themed = 'import { Menu } from "../components/ui/Menu";\nconst a = "bg-card";';
    expect(judgeSource(s, themed).ok).toBe(true);
    expect(judgeSource(s, `${themed}\nconst b = "opacity-50";`).ok).toBe(false);
    expect(judgeSource(s, `${themed}\nconst b = "active:opacity-60";`).ok).toBe(true);
    expect(judgeSource(s, `${themed}\nconst b = "bg-transparent";`).ok).toBe(false);
    expect(judgeSource(s, `${themed}\nconst b = "#112233";`).ok).toBe(false);
  });

  it("keeps the allowlist justified and live", () => {
    for (const a of CALL_SITE_ALLOWLIST) {
      expect(a.reason.length, a.file).toBeGreaterThan(20);
      expect(NodeFS.existsSync(NodePath.join(REPO_ROOT, a.file)), a.file).toBe(true);
    }
  });
});
