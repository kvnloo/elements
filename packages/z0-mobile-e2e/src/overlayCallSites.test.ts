// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  CALL_SITE_ALLOWLIST,
  LAYOUT_ONLY_ALLOWLIST,
  judgeAllCallSites,
  judgeSource,
  renderedTags,
} from "./overlayCallSites.js";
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

  it.skipIf(!process.env.Z0_CALLSITES_OUT)("writes {file: ok} for surface-coverage.py", () => {
    const out: Record<string, boolean> = {};
    for (const v of verdicts) out[v.file] = v.ok;
    NodeFS.writeFileSync(process.env.Z0_CALLSITES_OUT!, `${JSON.stringify(out, null, 1)}\n`);
  });

  it("closes the short-primitive hole: a <60-line primitive that renders a View needs evidence", () => {
    const s = {
      id: "p",
      kind: "sheet-component",
      file: "apps/mobile/src/components/ui/Fake.tsx",
      line: 1,
      reach: {},
    } as const;
    const tiny =
      'import { View } from "react-native";\nexport const A = () => <View className="p-4" />;';
    const v = judgeSource(s, tiny);
    expect(v.role).toBe("primitive");
    expect(v.ok).toBe(false);
    expect(v.why).toMatch(/renders <View>/);
    expect(judgeSource(s, `${tiny}\nconst t = "bg-sheet";`).ok).toBe(true);
    expect(
      judgeSource(
        s,
        "export type A = { readonly id: string };\nexport const K = useRef<View>(null);",
      ).why,
    ).toMatch(/no rendered JSX/);
  });

  it("closes the fall-through hole: an unproven call site is not 'paints no surface'", () => {
    const s = {
      id: "c",
      kind: "modal",
      file: "apps/mobile/src/features/X.tsx",
      line: 1,
      reach: {},
    } as const;
    for (const tag of ["View", "Pressable", "Modal", "ScrollView", "Text"]) {
      const v = judgeSource(s, `export const A = () => <${tag} className="flex-1">x</${tag}>;`);
      expect(v.ok, tag).toBe(false);
      expect(v.why).not.toMatch(/paints no surface/);
    }
    expect(judgeSource(s, "export const f = () => 1;").ok).toBe(true);
  });

  it("only passes a layout-only wrapper when it is allowlisted AND paints nothing", () => {
    const file = LAYOUT_ONLY_ALLOWLIST[0]!.file;
    const s = { id: "l", kind: "modal", file, line: 1, reach: {} } as const;
    const layout = 'export const A = () => <View className="absolute" />;';
    expect(judgeSource(s, layout).why).toMatch(/^layout-only allowlisted/);
    expect(judgeSource(s, `${layout}\nconst c = "bg-muted";`).ok).toBe(false);
  });

  it("keeps the layout-only allowlist justified, live and still layout-only", () => {
    for (const a of LAYOUT_ONLY_ALLOWLIST) {
      expect(a.reason.length, a.file).toBeGreaterThan(20);
      const raw = NodeFS.readFileSync(NodePath.join(REPO_ROOT, a.file), "utf8");
      expect(renderedTags(raw).length, a.file).toBeGreaterThan(0);
    }
  });

  it("pins exact verdict counts by why", () => {
    const counts: Record<string, number> = {};
    for (const v of verdicts) {
      const k = v.why.replace(/:.*/, "");
      counts[k] = (counts[k] ?? 0) + 1;
    }
    expect(counts).toEqual({
      "themed presenter": 91,
      allowlisted: 21,
      "no rendered JSX (types/contract only)": 4,
      "native presenter": 2,
      "layout-only allowlisted": 4,
      "themed surface tokens": 1,
    });
  });

  it("keeps the allowlist justified and live", () => {
    for (const a of CALL_SITE_ALLOWLIST) {
      expect(a.reason.length, a.file).toBeGreaterThan(20);
      expect(NodeFS.existsSync(NodePath.join(REPO_ROOT, a.file)), a.file).toBe(true);
    }
  });
});
