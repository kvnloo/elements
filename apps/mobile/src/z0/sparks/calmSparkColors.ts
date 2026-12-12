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

/**
 * The calm canvas must not paint the flattened (opaque) screen color in glass mode: the scene
 * colors are alpha 0 there so the wallpaper shows through, and `flattenThemeColor` would turn
 * that back into an opaque slab clipped by the rounded `ScreenContent` shell.
 */
export function calmCanvasBackground(glassOn: boolean, screenBg: string): string {
  return glassOn ? "transparent" : screenBg;
}
