// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  OVERLAY_PATTERNS,
  buildSurfaceInventory,
  sourceFiles,
  type SurfaceManifest,
} from "./surfaceInventory.js";

const REPO_ROOT = NodePath.resolve(__dirname, "..", "..", "..");
const MANIFEST_PATH = NodePath.join(REPO_ROOT, "packages/z0-mobile-e2e/surfaces.json");
const manifest = JSON.parse(NodeFS.readFileSync(MANIFEST_PATH, "utf8")) as SurfaceManifest;

describe("surface inventory", () => {
  it("surfaces.json matches a fresh scan of apps/mobile/src (run bin/surface-inventory)", () => {
    expect(manifest).toEqual(buildSurfaceInventory(REPO_ROOT));
  });

  it("lists every file in source that hosts a Modal/sheet/popover/menu/dialog/alert/toast", () => {
    const listed = new Set(manifest.surfaces.map((s) => `${s.kind}|${s.file}`));
    const missing: string[] = [];
    for (const file of sourceFiles(REPO_ROOT)) {
      const source = NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8");
      for (const { kind, re } of OVERLAY_PATTERNS) {
        if (re.test(source) && !listed.has(`${kind}|${file}`)) missing.push(`${kind} ${file}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("lists every route declared through createNativeStackScreen", () => {
    const routeFiles = manifest.surfaces.filter((s) => s.kind === "route");
    const declared = sourceFiles(REPO_ROOT).reduce((n, file) => {
      const source = NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8");
      return (
        n + (source.match(/^\s{2,}[A-Za-z0-9_]+:\s*createNativeStackScreen\(\{/gm)?.length ?? 0)
      );
    }, 0);
    expect(routeFiles.length).toBe(declared);
    expect(declared).toBeGreaterThan(100);
  });

  it("gives every surface a way to reach it and a unique id", () => {
    const ids = manifest.surfaces.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of manifest.surfaces) {
      expect(s.reach.deepLink ?? s.reach.tapPath, s.id).toBeTruthy();
    }
  });
});
