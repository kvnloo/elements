import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  THREAD_LIST_V2_DRAW_DISTANCE_ANDROID,
  THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT,
  threadListV2DrawDistance,
} from "./thread-list-draw-distance";

const ANDROID_ROW_HEIGHT_DP = 66;
const ANDROID_CHROME_VIEWS = 136;
const ANDROID_VIEW_CEILING = 450;
const VIEWS_PER_ROW_AFTER_DIET = 14;
const ANDROID_VIEWPORT_DP = 891;

describe("threadListV2DrawDistance", () => {
  it("uses 250 dp on Android and leaves iOS and other platforms at 1000 dp", () => {
    expect(threadListV2DrawDistance("android")).toBe(250);
    expect(threadListV2DrawDistance("ios")).toBe(1_000);
    expect(threadListV2DrawDistance("web")).toBe(1_000);
    expect(THREAD_LIST_V2_DRAW_DISTANCE_ANDROID).toBe(250);
    expect(THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT).toBe(1_000);
  });

  it("mounts ~20 rows on a 891 dp Android viewport and stays within the 450 View budget", () => {
    const rows = Math.ceil(
      (ANDROID_VIEWPORT_DP + 2 * THREAD_LIST_V2_DRAW_DISTANCE_ANDROID) / ANDROID_ROW_HEIGHT_DP,
    );
    expect(rows).toBeGreaterThanOrEqual(18);
    expect(rows).toBeLessThanOrEqual(22);
    expect(ANDROID_CHROME_VIEWS + rows * VIEWS_PER_ROW_AFTER_DIET).toBeLessThanOrEqual(
      ANDROID_VIEW_CEILING,
    );
  });

  it("is wired into the Home list, not the thread-detail timeline rail list", () => {
    const home = NodeFS.readFileSync(new URL("./HomeScreen.tsx", import.meta.url), "utf8");
    expect(home).toContain("drawDistance={threadListV2DrawDistance(Platform.OS)}");
    // ElementsTimelineRail scrubs ThreadFeed (its own drawDistance), never this list, and does
    // not read the draw distance: shrinking Home cannot change rail offsets or scrub targets.
    const rail = NodeFS.readFileSync(
      new URL("../../z0/timeline/ElementsTimelineRail.tsx", import.meta.url),
      "utf8",
    );
    expect(rail).not.toMatch(/drawDistance|thread-list-draw-distance/);
  });
});
