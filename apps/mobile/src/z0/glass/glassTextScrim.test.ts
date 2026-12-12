import { describe, expect, it } from "vite-plus/test";

import {
  GLASS_TEXT_SCRIM_SHAPES,
  glassTextScrimBackground,
  glassTextScrimLayerStyle,
  glassTextScrimStyle,
  type GlassTextScrimShape,
} from "./glassTextScrim";

const SCRIM = "rgba(16, 18, 24, 0.72)";

describe("glassTextScrim", () => {
  it("paints nothing outside glass mode, so solid themes keep their layout", () => {
    for (const shape of Object.keys(GLASS_TEXT_SCRIM_SHAPES) as GlassTextScrimShape[]) {
      expect(glassTextScrimStyle(undefined, shape)).toBeUndefined();
    }
    expect(glassTextScrimLayerStyle(undefined)).toBeUndefined();
  });

  it("bleeds each surface past its content without moving it", () => {
    for (const shape of Object.keys(GLASS_TEXT_SCRIM_SHAPES) as GlassTextScrimShape[]) {
      const style = glassTextScrimStyle(SCRIM, shape)!;
      expect(style.backgroundColor).toBe(SCRIM);
      expect(style.borderRadius).toBeGreaterThan(0);
      expect((style.marginHorizontal as number) + (style.paddingHorizontal as number)).toBe(0);
      expect((style.marginVertical as number) + (style.paddingVertical as number)).toBe(0);
    }
  });

  it("backs feed rows with an absolute layer that leaves glass between rows", () => {
    const layer = glassTextScrimLayerStyle(SCRIM)!;
    expect(layer.position).toBe("absolute");
    expect(layer.backgroundColor).toBe(SCRIM);
    expect(layer.top).toBeGreaterThan(0);
    expect(layer.bottom).toBeGreaterThan(0);
    expect(layer.borderRadius).toBe(GLASS_TEXT_SCRIM_SHAPES.band.radius);
  });

  it("falls back to the solid fill when glass is off", () => {
    expect(glassTextScrimBackground(SCRIM, "#fff")).toBe(SCRIM);
    expect(glassTextScrimBackground(undefined, "#fff")).toBe("#fff");
  });
});
