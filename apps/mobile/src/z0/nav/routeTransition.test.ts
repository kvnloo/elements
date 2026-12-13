import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { androidRouteAnimation, threadMorphDrives } from "./routeTransition";

const ROUTES = [
  "Thread",
  "NewTaskDraft",
  "Settings",
  "Z0Call",
  "PullRequest",
  "Home",
  "FilePreview",
];

describe("androidRouteAnimation", () => {
  it("turns the native transition off only while the morph drives Thread", () => {
    expect(
      androidRouteAnimation({
        routeName: "Thread",
        splitAnimation: undefined,
        glass: true,
        morphDrives: true,
      }),
    ).toBe("none");
  });

  it.each([true, false])(
    "Thread crossfades when the morph is not driving it (glass=%s)",
    (glass) => {
      expect(
        androidRouteAnimation({
          routeName: "Thread",
          splitAnimation: undefined,
          glass,
          morphDrives: false,
        }),
      ).toBe("fade");
    },
  );

  it.each(ROUTES)("%s crossfades under window glass", (routeName) => {
    expect(
      androidRouteAnimation({
        routeName,
        splitAnimation: undefined,
        glass: true,
        morphDrives: false,
      }),
    ).toBe("fade");
  });

  it("leaves non-thread routes on the platform default without glass", () => {
    expect(
      androidRouteAnimation({
        routeName: "Settings",
        splitAnimation: undefined,
        glass: false,
        morphDrives: false,
      }),
    ).toBeUndefined();
  });

  it("keeps the split-view destination animation", () => {
    expect(
      androidRouteAnimation({
        routeName: "Thread",
        splitAnimation: "none",
        glass: true,
        morphDrives: false,
      }),
    ).toBe("none");
    expect(
      androidRouteAnimation({
        routeName: "SettingsAbout",
        splitAnimation: "fade",
        glass: false,
        morphDrives: false,
      }),
    ).toBe("fade");
  });
});

describe("threadMorphDrives", () => {
  it("drives only the compact Android Z0LIVE window", () => {
    expect(threadMorphDrives({ android: true, z0live: true, usesSplitView: false })).toBe(true);
    expect(threadMorphDrives({ android: true, z0live: true, usesSplitView: true })).toBe(false);
    expect(threadMorphDrives({ android: true, z0live: false, usesSplitView: false })).toBe(false);
    expect(threadMorphDrives({ android: false, z0live: true, usesSplitView: false })).toBe(false);
  });

  it("is the one predicate both the stack and the morph frame use", () => {
    const read = (path: string) => NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
    expect(read("../../Stack.tsx")).toMatch(/androidRouteAnimation\(\{[\s\S]*threadMorphDrives\(/);
    expect(read("../motion/ThreadWindowMorphFrame.tsx")).toContain("threadMorphDrives({");
    expect(read("../../Stack.tsx")).not.toMatch(/"none" as const/);
  });
});
