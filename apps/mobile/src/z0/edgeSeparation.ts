import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

export const LIGHT_EDGE_MIN_CONTRAST = 1.5;

/**
 * Hairline for Z0LIVE=1 floating chrome (island, thumb dock, attached composer bar).
 * Light pale pages swallow a 12% alpha edge (R37 P2-3), so the edge is lifted until it holds
 * >= 1.5:1 against both the page and the surface it encloses. Dark keeps its alpha edge.
 */
export function z0EdgeColor(
  theme: MobileThemeVariables,
  dark: boolean,
  surface: string,
  darkAlpha: number,
  lightAlpha: number,
  fallbackScreen = "#ffffff",
) {
  if (dark) return themeColorWithAlpha(theme["--color-foreground"], darkAlpha);
  const screen = flattenThemeColor(theme["--color-screen"], fallbackScreen);
  const base = flattenThemeColor(
    themeColorWithAlpha(theme["--color-foreground"], lightAlpha),
    screen,
  );
  return themeColorWithContrast(base, [screen, surface], LIGHT_EDGE_MIN_CONTRAST);
}
