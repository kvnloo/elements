import { describe, expect, it } from "vite-plus/test";

import { resolveIslandCutoutGeometry } from "./islandGeometry";

describe("resolveIslandCutoutGeometry", () => {
  it("aligns below a centered punch-hole camera cutout on S25/S22", () => {
    const geom = resolveIslandCutoutGeometry({
      reading: {
        supported: true,
        rects: [{ x: 189, y: 8, width: 22, height: 22 }],
        windowWidth: 400,
        windowHeight: 880,
        safeInsetTop: 36,
        statusBarTop: 34,
        rotation: 0,
      },
      safeTopInset: 34,
      windowWidth: 400,
      hasLiveWing: true,
    });

    expect(geom.hasCenterCutout).toBe(true);
    expect(geom.cutoutCenterX).toBe(200);
    expect(geom.topPadding).toBe(40);
    expect(geom.islandWidth).toBe(264);
  });

  it("handles missing or corner cutouts gracefully", () => {
    const geom = resolveIslandCutoutGeometry({
      reading: {
        supported: false,
        rects: [],
      },
      safeTopInset: 24,
      windowWidth: 360,
      hasLiveWing: false,
    });

    expect(geom.hasCenterCutout).toBe(false);
    expect(geom.cutoutRect).toBeNull();
    expect(geom.topPadding).toBe(28);
    expect(geom.islandWidth).toBe(224);
  });
});
