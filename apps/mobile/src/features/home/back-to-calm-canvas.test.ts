import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { BACK_TO_CALM_CANVAS_MIN_HEIGHT } from "./back-to-calm-canvas";

const S22_PLUS_SCALE = 2.625;
const A1_MIN_DP = 44;

describe("BACK_TO_CALM_CANVAS_MIN_HEIGHT", () => {
  it("is at least 46 dp", () => {
    expect(BACK_TO_CALM_CANVAS_MIN_HEIGHT).toBeGreaterThanOrEqual(46);
  });

  it("stays >= 44 dp after px flooring at the S22+ 2.625x scale", () => {
    const flooredDp = Math.floor(BACK_TO_CALM_CANVAS_MIN_HEIGHT * S22_PLUS_SCALE) / S22_PLUS_SCALE;
    expect(flooredDp).toBeGreaterThanOrEqual(A1_MIN_DP);
    // Why 44 is not enough: 115.5 px floors to 115 px = 43.81 dp.
    expect(Math.floor(44 * S22_PLUS_SCALE) / S22_PLUS_SCALE).toBeLessThan(A1_MIN_DP);
  });

  it("is wired as minHeight on the back-to-calm-canvas pill in HomeScreen", () => {
    const home = NodeFS.readFileSync(new URL("./HomeScreen.tsx", import.meta.url), "utf8");
    const at = home.indexOf('testID="back-to-calm-canvas"');
    expect(at).toBeGreaterThan(-1);
    expect(home.slice(at, at + 600)).toContain("minHeight: BACK_TO_CALM_CANVAS_MIN_HEIGHT");
    expect(home).toContain('from "./back-to-calm-canvas"');
  });
});
