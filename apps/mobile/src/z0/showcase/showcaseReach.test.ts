import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { SHOWCASE_ENABLED } from "./flag";
import {
  SHOWCASE_ROUTE_REACH,
  SHOWCASE_STATE_IDS,
  SHOWCASE_DRAFT_ROUTES,
  showcaseDraftSeed,
  showcaseReachLink,
  showcaseRouteName,
  showcaseRouteParams,
} from "./showcaseReach";

type S = { id: string; kind: string; reach: { deepLink?: string; showcaseLink?: string } };
const surfaces = (
  JSON.parse(
    NodeFS.readFileSync(
      new URL("../../../../../packages/z0-mobile-e2e/surfaces.json", import.meta.url),
      "utf8",
    ),
  ) as { surfaces: S[] }
).surfaces;
const IDS = { environmentId: "env-1", threadId: "remote-command-center" };

describe("showcase reach", () => {
  it("is inert unless EXPO_PUBLIC_SHOWCASE=1: no route/state renders without the flag", () => {
    expect(process.env.EXPO_PUBLIC_SHOWCASE).not.toBe("1");
    expect(SHOWCASE_ENABLED).toBe(false);
    const routes = NodeFS.readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
    expect(routes).toContain("SHOWCASE_ENABLED ? showcaseScreens : {}");
    // The reach table is only reachable through the gated ShowcaseSurface screen.
    const entries = NodeFS.readdirSync(new URL("../../", import.meta.url), { recursive: true })
      .map(String)
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|^z0\/showcase\//.test(f));
    const importers = entries.filter((f) =>
      /showcaseReach|ShowcaseStates|ShowcaseRouteRedirect/.test(
        NodeFS.readFileSync(new URL(`../../${f}`, import.meta.url), "utf8"),
      ),
    );
    expect(importers).toEqual([]);
  });

  it("gives all 64 navigate()-only and draft-flow routes a fixture reach and covers every route that needs one", () => {
    expect(Object.keys(SHOWCASE_ROUTE_REACH)).toHaveLength(64);
    const routes = surfaces.filter((s) => s.kind === "route");
    for (const name of Object.keys(SHOWCASE_ROUTE_REACH)) {
      const s = routes.find((r) => r.id === `route:${name}`);
      expect(s, name).toBeDefined();
      expect(s?.reach.showcaseLink, name).toBe(showcaseReachLink("elements", `route:${name}`));
    }
    const missing = routes.filter((r) => !r.reach.deepLink?.length && !r.reach.showcaseLink);
    expect(missing.map((r) => r.id)).toEqual([]);
  });

  it("seeds a draft Thread with the fixture project for every draft-flow route", () => {
    expect(SHOWCASE_DRAFT_ROUTES).toEqual(
      expect.arrayContaining(["NewTaskBranch", "NewTaskThreadSettings"]),
    );
    for (const name of SHOWCASE_DRAFT_ROUTES) expect(showcaseRouteParams(name, IDS)).toEqual({});
    expect(showcaseDraftSeed({ ...IDS, projectId: "t3code" })).toEqual({
      draft: { environmentId: "env-1", projectId: "t3code" },
    });
  });

  it("opens ThreadWorkspace in project mode so the destination picker renders (R36 P1-5)", () => {
    expect(showcaseRouteParams("ThreadWorkspace", IDS)).toMatchObject({ mode: "project" });
  });

  it("gives all 10 state surfaces a showcase link", () => {
    expect(SHOWCASE_STATE_IDS).toHaveLength(10);
    const states = surfaces.filter((s) => s.kind === "state");
    expect(states.map((s) => s.id).sort()).toEqual([...SHOWCASE_STATE_IDS].sort());
    for (const s of states) expect(s.reach.showcaseLink, s.id).toBeDefined();
  });

  it("builds fixture params from the seeded environment/thread and rejects unknown names", () => {
    expect(showcaseRouteParams("Thread", IDS)).toEqual({
      environmentId: "env-1",
      threadId: "remote-command-center",
    });
    expect(showcaseRouteParams("Home", IDS)).toEqual({});
    expect(showcaseRouteParams("toString", IDS)).toBeNull();
    expect(showcaseRouteParams("Nope", IDS)).toBeNull();
    expect(showcaseRouteName("route:Thread")).toBe("Thread");
    expect(showcaseRouteName("state:components/ui/EmptyState.tsx")).toBeNull();
    expect(showcaseRouteName(undefined)).toBeNull();
  });
});
