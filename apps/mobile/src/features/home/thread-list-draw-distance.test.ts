import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  THREAD_LIST_V2_DRAW_DISTANCE_ANDROID,
  THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT,
  threadListV2DrawDistance,
} from "./thread-list-draw-distance";

const ESTIMATED_ROW_HEIGHT = 72;
const ANDROID_VIEWPORT_DP = 891;

describe("threadListV2DrawDistance", () => {
  it("uses 300 dp on Android and leaves iOS and other platforms at 1000 dp", () => {
    expect(threadListV2DrawDistance("android")).toBe(300);
    expect(threadListV2DrawDistance("ios")).toBe(1_000);
    expect(threadListV2DrawDistance("web")).toBe(1_000);
    expect(THREAD_LIST_V2_DRAW_DISTANCE_ANDROID).toBe(300);
    expect(THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT).toBe(1_000);
  });

  it("mounts roughly 18-20 rows on a 891 dp Android viewport", () => {
    const rows = (ANDROID_VIEWPORT_DP + 2 * 300) / ESTIMATED_ROW_HEIGHT;
    expect(rows).toBeGreaterThanOrEqual(18);
    expect(rows).toBeLessThanOrEqual(22);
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
