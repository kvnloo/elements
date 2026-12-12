import { describe, expect, it } from "vite-plus/test";

import { flattenThemeColor, themeColorContrastRatio } from "../../lib/mobileTheme";
import { readGeneratedMobileThemeVariables } from "../../lib/mobileTheme.test-support";
import { applyWindowGlass, resolveWindowGlassPlan } from "../glass/windowGlass";
import { CALM_TEXT_MIN_CONTRAST, calmCanvasBackground, calmMutedColor } from "./calmSparkColors";

const THEMES = ["t3-chat", "grove", "ocean", "ember", "iris"].flatMap((name) => [
  `${name}-light`,
  `${name}-dark`,
]);

describe("CalmSparkCanvas muted text / 'elements' wordmark", () => {
  it.each(THEMES)("%s meets WCAG AA against the screen background", (themeName) => {
    const theme = readGeneratedMobileThemeVariables(themeName);
    const screenBg = flattenThemeColor(theme["--color-screen"], theme["--color-card"]);
    const ratio = themeColorContrastRatio(calmMutedColor(theme, screenBg), screenBg);
    expect(ratio).toBeGreaterThanOrEqual(CALM_TEXT_MIN_CONTRAST);
  });
  it("covers all 10 light+dark themes", () => {
    expect(THEMES).toHaveLength(10);
  });
});

describe("calmCanvasBackground", () => {
  it("is transparent in glass mode and the flattened screen color otherwise", () => {
    expect(calmCanvasBackground(true, "#0c0c0a")).toBe("transparent");
    expect(calmCanvasBackground(false, "#0c0c0a")).toBe("#0c0c0a");
  });

  it.each(["t3-chat-dark", "t3-chat-light"])(
    "%s: glass zeroes --color-screen yet its flattened fallback is opaque (the slab)",
    (themeName) => {
      const dark = themeName.endsWith("dark");
      const glass = applyWindowGlass(
        readGeneratedMobileThemeVariables(themeName),
        resolveWindowGlassPlan("clear", true),
      );
      const flattened = flattenThemeColor(glass["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
      expect(flattened).toBe(dark ? "#0c0c0a" : "#ffffff");
      expect(calmCanvasBackground(true, flattened)).toBe("transparent");
    },
  );
});
