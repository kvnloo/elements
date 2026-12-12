import {
  flattenThemeColor,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";

/** WCAG AA body-text floor; the "elements" wordmark and every muted label sit on it. */
export const CALM_TEXT_MIN_CONTRAST = 4.5;

export function calmScreenBg(theme: MobileThemeVariables, dark: boolean): string {
  return flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
}

export function calmMutedColor(theme: MobileThemeVariables, dark: boolean): string {
  return themeColorWithContrast(
    theme["--color-foreground-muted"],
    calmScreenBg(theme, dark),
    CALM_TEXT_MIN_CONTRAST,
  );
}
