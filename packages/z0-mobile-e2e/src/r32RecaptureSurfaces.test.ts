// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { R32_RECAPTURE_ROUTES, recaptureLink, type SurfaceEntry } from "./r32RecaptureSurfaces.js";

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
  for (const route of R32_RECAPTURE_ROUTES) {
    it(`${route} has a valid link`, () => {
      const link = recaptureLink(surfaces, route);
      expect(link, `${route} must have a deepLink or showcaseLink`).toBeTruthy();
      const entry = surfaces.find((s) => s.id === `route:${route}`)!;
      if (entry.reach?.deepLink && !entry.reach.needsParams) {
        expect(link).toBe(entry.reach.deepLink);
      } else {
        // Needs params: only the showcase link supplies them, and the reach table must define them.
        expect(link).toBe(`elements://showcase/surface?id=${encodeURIComponent(`route:${route}`)}`);
        expect(reachRoutes.has(route), `${route} missing from SHOWCASE_ROUTE_REACH`).toBe(true);
      }
    });
  }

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
