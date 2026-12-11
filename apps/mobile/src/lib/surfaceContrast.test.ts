import { BUILT_IN_THEME_IDS } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { flattenThemeColor, getMobileThemeVariables, themeColorContrastRatio } from "./mobileTheme";
import { placeholderOnSubtle, tintedPrimaryBadge } from "./surfaceContrast";

const CASES = BUILT_IN_THEME_IDS.flatMap((id) =>
  (["light", "dark"] as const).map((appearance) => [id, appearance] as const),
);

describe("surface contrast helpers", () => {
  it.each(CASES)("placeholder is >= 4.5:1 on bg-subtle for %s %s", (id, appearance) => {
    const theme = getMobileThemeVariables(id, appearance);
    const subtle = flattenThemeColor(theme["--color-subtle"], theme["--color-sheet-solid"]);
    expect(themeColorContrastRatio(placeholderOnSubtle(theme), subtle)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(CASES)(
    "Hermes profile badge text is >= 4.5:1 on its blended pill for %s %s",
    (id, appearance) => {
      const theme = getMobileThemeVariables(id, appearance);
      const screenBg = flattenThemeColor(
        theme["--color-screen"],
        appearance === "dark" ? "#0c0c0a" : "#ffffff",
      );
      const flatCard = flattenThemeColor(theme["--color-grouped-card"], screenBg);
      const badge = tintedPrimaryBadge(theme, screenBg, flatCard);
      const pill = flattenThemeColor(badge.background, flatCard);
      expect(themeColorContrastRatio(badge.text, pill)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
