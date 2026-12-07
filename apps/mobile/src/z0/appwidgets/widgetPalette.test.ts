import { describe, expect, it } from "vite-plus/test";

import { widgetPalette } from "./widgetPalette";

describe("widgetPalette", () => {
  const palette = widgetPalette({ surface: "#102030", onSurface: "#ffffff", primary: "#c8be72" });

  it("anchors each ramp at white, the seed and black", () => {
    expect(palette.system_accent1_0).toBe("#ffffff");
    expect(palette.system_accent1_500).toBe("#c8be72");
    expect(palette.system_accent1_1000).toBe("#000000");
    expect(palette.system_neutral1_500).toBe("#102030");
  });

  it("falls back to the primary and surface seeds for missing roles", () => {
    expect(palette.system_accent2_500).toBe("#c8be72");
    expect(palette.system_accent3_500).toBe("#c8be72");
    expect(palette.system_neutral2_500).toBe("#102030");
  });

  it("covers all 13 tones of the 5 system ramps", () => {
    expect(Object.keys(palette)).toHaveLength(65);
  });
});
