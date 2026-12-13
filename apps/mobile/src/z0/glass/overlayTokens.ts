import {
  RENDERED_TEXT_CONTRAST,
  flattenThemeColor,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import type { GlassModeTokens } from "./glassV2";

export type OverlayTokens = GlassModeTokens & {
  readonly scrim: string;
  readonly danger: string;
};

/**
 * Pure resolver behind `useOverlayTokens`. The surface flattens onto an OPAQUE base: under window
 * glass `--color-screen` and `--color-sheet-solid` are cleared to alpha 0, so flattening onto them
 * would leak the rows behind the overlay. `--color-overlay-solid` stays alpha 1 in every mode.
 */
export function resolveOverlayTokens(
  theme: Readonly<Record<string, string | undefined>>,
  appearance: "light" | "dark",
): OverlayTokens {
  const dark = appearance === "dark";
  const base = dark ? "#000000" : "#ffffff";
  const surface = flattenThemeColor(
    theme["--color-overlay-solid"] ?? theme["--color-card-alt"] ?? base,
    base,
  );
  const ink = themeColorWithContrast(
    theme["--color-foreground"] ?? (dark ? "#ffffff" : "#000000"),
    surface,
    RENDERED_TEXT_CONTRAST,
  );
  const primary = flattenThemeColor(theme["--color-primary"] ?? ink, surface);
  const accentText = themeColorWithContrast(
    theme["--color-primary-text"] ?? primary,
    surface,
    RENDERED_TEXT_CONTRAST,
  );
  const border = flattenThemeColor(theme["--color-border"] ?? ink, surface);
  return {
    label: "",
    tint: surface,
    alpha: 1,
    ink,
    accent: primary,
    accentText,
    rimA: border,
    rimB: border,
    onAccent: themeColorWithContrast(
      theme["--color-primary-foreground"] ?? surface,
      primary,
      RENDERED_TEXT_CONTRAST,
    ),
    scrim: dark ? "rgba(0,0,0,0.62)" : "rgba(0,0,0,0.38)",
    danger: themeColorWithContrast(
      theme["--color-danger-foreground"] ?? ink,
      surface,
      RENDERED_TEXT_CONTRAST,
    ),
  };
}
