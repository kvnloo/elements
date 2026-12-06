import { describe, expect, it } from "vite-plus/test";

import {
  BODY_CONTRAST_MIN,
  NAV_GHOST_MAX,
  SCRIM_MAX_ALPHA,
  WALLPAPER_EXTREMES,
  blend,
  solveNavPillAlpha,
  solveScrimAlpha,
  type Rgb,
} from "./glassScrim";
import { LIVING_NIGHT, resolvePywal } from "./pywalPipeline";
import { contrast } from "./themeContrastAudit";

const ACCENT = ["#f4ebff", "#e0d0ff", "#c8b0ff", "#b090f5", "#9878e0", "#8060c8", "#6848a8"];

describe("5-step pywal", () => {
  it("rejects a black Wallpaper Engine seed and falls to Living Night", () => {
    const r = resolvePywal({ wallpaperArgb: [-16777216] });
    expect(r.source).toBe("living-night");
    expect(r.colors.primary).toBe("#d7b986");
    expect(r.skipped[0]).toMatch(/degenerate/u);
  });
  it("prefers One UI accent over desktop, desktop over match-screen", () => {
    expect(resolvePywal({ oneUiAccent1: ACCENT, desktop: LIVING_NIGHT }).source).toBe(
      "one-ui-accent",
    );
    expect(
      resolvePywal({ desktop: LIVING_NIGHT, matchMyScreen: ["#3366ff"], matchMyScreenOptIn: true })
        .source,
    ).toBe("desktop");
  });
  it("never uses Match My Screen without opt-in, and drops black captures", () => {
    expect(resolvePywal({ matchMyScreen: ["#3366ff"] }).source).toBe("living-night");
    expect(resolvePywal({ matchMyScreen: ["#000000"], matchMyScreenOptIn: true }).source).toBe(
      "living-night",
    );
    expect(
      resolvePywal({ matchMyScreen: ["#000000", "#3366ff"], matchMyScreenOptIn: true }).source,
    ).toBe("match-screen");
  });
  it("ignores a degenerate desktop primary", () => {
    expect(resolvePywal({ desktop: { ...LIVING_NIGHT, primary: "#010101" } }).source).toBe(
      "living-night",
    );
  });
});

describe("scrim over 20 wallpaper extremes", () => {
  const hex = (h: string): Rgb =>
    [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
  const text = hex(LIVING_NIGHT.onSurface);
  const ground = hex(LIVING_NIGHT.surface);

  it("has 20 extremes", () => expect(WALLPAPER_EXTREMES).toHaveLength(20));

  it("body text reaches >= 4.5:1 on every extreme", () => {
    for (const wp of WALLPAPER_EXTREMES) {
      const a = solveScrimAlpha(wp, ground, text);
      expect(a).toBeLessThanOrEqual(SCRIM_MAX_ALPHA);
      expect(contrast(text, blend(ground, wp, a)), `wp ${wp}`).toBeGreaterThanOrEqual(
        BODY_CONTRAST_MIN,
      );
    }
  });

  it("nav pill hides scrolling row text (<= 1.25:1) on every extreme", () => {
    for (const wp of WALLPAPER_EXTREMES) {
      const a = solveNavPillAlpha(wp, ground, text);
      expect(
        contrast(blend(ground, text, a), blend(ground, wp, a)),
        `wp ${wp}`,
      ).toBeLessThanOrEqual(NAV_GHOST_MAX);
    }
  });
});
