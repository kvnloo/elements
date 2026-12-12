// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  DRAFT_FLOW_RECAPTURE_ROUTES,
  R32_RECAPTURE_ROUTES,
  recaptureArtifactNames,
  recaptureLink,
  recaptureMatrixArgs,
  type SurfaceEntry,
} from "./r32RecaptureSurfaces.js";

const PKG_ROOT = NodePath.resolve(import.meta.dirname, "..");
const REPO_ROOT = NodePath.resolve(PKG_ROOT, "../..");
const surfaces = (
  JSON.parse(NodeFS.readFileSync(NodePath.join(PKG_ROOT, "surfaces.json"), "utf8")) as {
    surfaces: SurfaceEntry[];
  }
).surfaces;
const reachSource = NodeFS.readFileSync(
  NodePath.join(REPO_ROOT, "apps/mobile/src/z0/showcase/showcaseReach.ts"),
  "utf8",
);
const reachTable = reachSource.split("SHOWCASE_ROUTE_REACH")[1]?.split(/^};/m)[0] ?? "";
const reachRoutes = new Set(
  Array.from(reachTable.matchAll(/^ {2}([A-Za-z0-9]+):/gm), (m) => m[1]!),
);

describe("R32 recapture surfaces resolve to real routes (zero 'Route not found')", () => {
  it.each([...R32_RECAPTURE_ROUTES])("%s has a valid link", (route) => {
    {
      const link = recaptureLink(surfaces, route);
      expect(link, `${route} must have a deepLink or showcaseLink`).toBeTruthy();
      const entry = surfaces.find((s) => s.id === `route:${route}`)!;
      const draftFlow = (DRAFT_FLOW_RECAPTURE_ROUTES as ReadonlyArray<string>).includes(route);
      if (entry.reach?.deepLink && !entry.reach.needsParams && !draftFlow) {
        expect(link).toBe(entry.reach.deepLink);
      } else {
        // Needs params: only the showcase link supplies them, and the reach table must define them.
        expect(link).toBe(`elements://showcase/surface?id=${encodeURIComponent(`route:${route}`)}`);
        expect(reachRoutes.has(route), `${route} missing from SHOWCASE_ROUTE_REACH`).toBe(true);
      }
    }
  });

  it("never prefers a raw deep link that needs params", () => {
    const needs = surfaces.filter((s) => s.reach?.needsParams && s.reach.deepLink);
    for (const s of needs) {
      expect(recaptureLink(surfaces, s.id.replace(/^route:/, ""))).toBe(
        s.reach?.showcaseLink ?? null,
      );
    }
  });

  it("GitCommit, ThreadWorkspace and SettingsScheduledTaskEdit use the param-supplying showcase link", () => {
    for (const route of ["GitCommit", "ThreadWorkspace", "SettingsScheduledTaskEdit"]) {
      expect(recaptureLink(surfaces, route)).toContain("showcase/surface?id=route%3A" + route);
    }
  });
});

describe("R37 draft-flow routes open through a seeded draft (COVERAGE-1)", () => {
  it("NewTaskBranch and NewTaskThreadSettings use the showcase link, never the bare deep link", () => {
    for (const route of DRAFT_FLOW_RECAPTURE_ROUTES) {
      expect(recaptureLink(surfaces, route)).toBe(
        `elements://showcase/surface?id=${encodeURIComponent(`route:${route}`)}`,
      );
    }
  });

  it("the two routes never share a link, and the reach table seeds a draft for both", () => {
    const links = DRAFT_FLOW_RECAPTURE_ROUTES.map((route) => recaptureLink(surfaces, route));
    expect(new Set(links).size).toBe(links.length);
    const redirect = NodeFS.readFileSync(
      NodePath.join(REPO_ROOT, "apps/mobile/src/z0/showcase/ShowcaseRouteRedirect.tsx"),
      "utf8",
    );
    expect(redirect).toContain("showcaseDraftSeed");
    for (const route of DRAFT_FLOW_RECAPTURE_ROUTES) {
      expect(reachSource).toMatch(new RegExp(`"${route}",`));
    }
  });

  it("surface-matrix.py fails a recapture whose NewTaskBranch and NewTaskThreadSettings are identical", () => {
    const py = NodeFS.readFileSync(NodePath.join(PKG_ROOT, "bin/surface-matrix.py"), "utf8");
    expect(py).toContain("identical_cell_pngs");
    expect(py).toMatch(
      /cells pass"\)\n\s+if identical_pairs\(out, cells\):\n\s+raise SystemExit\(1\)/,
    );
  });
});

describe("R37 recapture covers SettingsLabs top AND scrolled-bottom (P1-3)", () => {
  it("names SettingsLabs_{dark,light} and SettingsLabs_bottom_{dark,light}", () => {
    const names = recaptureArtifactNames();
    for (const n of [
      "SettingsLabs_dark",
      "SettingsLabs_light",
      "SettingsLabs_bottom_dark",
      "SettingsLabs_bottom_light",
    ]) {
      expect(names).toContain(n);
    }
    expect(names.filter((n) => n.includes("_bottom_"))).toHaveLength(2);
  });

  it("surface-matrix args select every recapture route and bottom-capture only SettingsLabs", () => {
    const { only, bottomOf } = recaptureMatrixArgs();
    const onlyRe = new RegExp(only);
    const bottomRe = new RegExp(bottomOf);
    for (const route of R32_RECAPTURE_ROUTES) expect(onlyRe.test(`route:${route}`)).toBe(true);
    expect(onlyRe.test("route:SettingsLabsExtra")).toBe(false);
    expect(bottomRe.test("route:SettingsLabs")).toBe(true);
    expect(bottomRe.test("route:Home")).toBe(false);
  });

  it("surface-matrix.py implements --bottom-of with the #bottom cell key", () => {
    const py = NodeFS.readFileSync(NodePath.join(PKG_ROOT, "bin/surface-matrix.py"), "utf8");
    expect(py).toContain('"--bottom-of"');
    expect(py).toContain("bottom_cell_key");
  });
});
