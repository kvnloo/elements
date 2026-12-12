import { themeColorWithContrast, type MobileThemeVariables } from "../../lib/mobileTheme";

/** WCAG AA body-text floor; the "elements" wordmark and every muted label sit on it. */
export const CALM_TEXT_MIN_CONTRAST = 4.5;

export function calmMutedColor(theme: MobileThemeVariables, screenBg: string): string {
  return themeColorWithContrast(
    theme["--color-foreground-muted"],
    screenBg,
    CALM_TEXT_MIN_CONTRAST,
  );
}
