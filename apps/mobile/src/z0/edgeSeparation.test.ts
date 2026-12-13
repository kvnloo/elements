import { describe, expect, it } from "vite-plus/test";

import { MOBILE_THEME_IDS, flattenThemeColor, themeColorWithAlpha } from "../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../lib/mobileThemeVariables";
import { LIGHT_EDGE_MIN_CONTRAST, z0EdgeColor } from "./edgeSeparation";

function luminance(hex: string) {
  const c = hex
    .slice(1, 7)
    .match(/.{2}/g)!
    .map((h) => Number.parseInt(h, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("z0EdgeColor", () => {
  it.each(MOBILE_THEME_IDS)(
    "%s light edge holds >=1.65:1 vs page and surface; dark unchanged",
    (id) => {
      const light = getMobileThemeRuntimeVariables(id, "light", "android");
      const screen = flattenThemeColor(light["--color-screen"], "#ffffff");
      for (const token of ["--color-card-alt", "--color-grouped-card"] as const) {
        const surface = flattenThemeColor(light[token], screen);
        const edge = z0EdgeColor(light, false, surface, screen, 0.16, 0.12);
        expect(contrast(edge, screen)).toBeGreaterThanOrEqual(LIGHT_EDGE_MIN_CONTRAST - 0.03);
        expect(contrast(edge, surface)).toBeGreaterThanOrEqual(LIGHT_EDGE_MIN_CONTRAST - 0.03);
      }
      const dark = getMobileThemeRuntimeVariables(id, "dark", "android");
      expect(z0EdgeColor(dark, true, "#151614", "#0c0c0a", 0.16, 0.12)).toBe(
        themeColorWithAlpha(dark["--color-foreground"], 0.16),
      );
    },
  );

  it.each(MOBILE_THEME_IDS)("%s light composer border holds >=1.5:1 vs page (R39 P2-3)", (id) => {
    const light = getMobileThemeRuntimeVariables(id, "light", "android");
    const screen = flattenThemeColor(light["--color-screen"], "#ffffff");
    const border = flattenThemeColor(light["--color-composer-border"], screen);
    expect(contrast(border, screen)).toBeGreaterThanOrEqual(1.5);
  });
});
