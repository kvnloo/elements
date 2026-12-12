import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "./mobileTheme";

const MIN_TEXT_CONTRAST = 4.5;

/** Placeholder colour that stays >= 4.5:1 on `bg-input` over the sheet (R36 P1-4: the commit box left the saturated `bg-subtle` pink). */
export function placeholderOnInput(theme: MobileThemeVariables): string {
  const subtle = flattenThemeColor(theme["--color-input"], theme["--color-sheet-solid"]);
  // Margin over 4.5: anti-aliased glyph pixels measured on device read ~0.1 lower than the token ratio.
  return themeColorWithContrast(theme["--color-placeholder"], subtle, MIN_TEXT_CONTRAST + 0.5);
}

/** Pill background + label for a chip drawn as `primary` at 18% alpha over a grouped card. */
export function tintedPrimaryBadge(
  theme: MobileThemeVariables,
  screenBg: string,
  flatCard: string,
): { readonly background: string; readonly text: string } {
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const background = themeColorWithAlpha(primary, 0.18);
  const text = themeColorWithContrast(
    theme["--color-primary-text"],
    flattenThemeColor(background, flatCard),
    MIN_TEXT_CONTRAST,
  );
  return { background, text };
}
