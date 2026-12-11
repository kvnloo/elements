import { describe, expect, it } from "vite-plus/test";

import { flattenThemeColor, themeColorContrastRatio } from "../../lib/mobileTheme";
import { readGeneratedMobileThemeVariables } from "../../lib/mobileTheme.test-support";
import { CALM_TEXT_MIN_CONTRAST, calmMutedColor } from "./calmSparkColors";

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
