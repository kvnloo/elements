import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

/** 1.65 leaves headroom so 8-bit quantization never lands under the 1.5:1 gate (R39 P2-3). */
export const LIGHT_EDGE_MIN_CONTRAST = 1.65;

/**
 * Hairline for Z0LIVE=1 floating chrome (island, thumb dock, attached composer bar).
 * Light pale pages swallow a 12% alpha edge (R37 P2-3), so the edge is lifted until it holds
 * >= 1.5:1 against both the page and the surface it encloses. Dark keeps its alpha edge.
 */
export function z0EdgeColor(
  theme: MobileThemeVariables,
  dark: boolean,
  surface: string,
  screen: string,
  darkAlpha: number,
  lightAlpha: number,
) {
  if (dark) return themeColorWithAlpha(theme["--color-foreground"], darkAlpha);
  const base = flattenThemeColor(
    themeColorWithAlpha(theme["--color-foreground"], lightAlpha),
    screen,
  );
  return themeColorWithContrast(base, [screen, surface], LIGHT_EDGE_MIN_CONTRAST);
}

/**
 * Hairline for an opaque overlay card (`--color-overlay-solid`) floating over a glass or solid
 * scene. The overlay itself is the page it must separate from, since under glass the screen is
 * see-through.
 */
export function z0OverlayEdgeColor(theme: MobileThemeVariables, dark: boolean) {
  const base = dark ? "#000000" : "#ffffff";
  const surface = flattenThemeColor(theme["--color-overlay-solid"] ?? base, base);
  return z0EdgeColor(theme, dark, surface, surface, 0.16, 0.12);
}
