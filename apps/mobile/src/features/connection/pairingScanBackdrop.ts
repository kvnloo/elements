import { flattenThemeColor, type MobileThemeVariables } from "../../lib/mobileTheme";

/**
 * QR "Tap to scan" panel gradient drawn from the active theme's surfaces, so it never falls back to
 * an off-palette neutral grey (R32 audit P1-6): centre lifts to `subtle`, edge settles on the card.
 */
export function pairingScanBackdrop(theme: MobileThemeVariables): {
  readonly center: string;
  readonly edge: string;
} {
  const sheet = theme["--color-sheet-solid"] ?? "black";
  const edge = flattenThemeColor(theme["--color-grouped-card"] ?? sheet, sheet);
  const center = flattenThemeColor(theme["--color-subtle"] ?? edge, edge);
  return { center, edge };
}
