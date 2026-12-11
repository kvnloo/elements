import { useMemo } from "react";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { flattenThemeColor, themeColorWithContrast } from "../../lib/mobileTheme";
import type { GlassModeTokens } from "./glassV2";

/**
 * The one source of overlay colours (popover, sheet, menu, dialog). Derived from the ACTIVE app
 * theme, so every overlay is opaque and on-theme in all 10 theme variants. The glass modes
 * (obsidian/vibrant/...) stay as an accent flavour for the dock, never as an overlay surface.
 */
export function useOverlayTokens(): GlassModeTokens & {
  readonly scrim: string;
  readonly danger: string;
} {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  return useMemo(() => {
    const dark = themeAppearance === "dark";
    const screen = flattenThemeColor(
      theme["--color-screen"] ?? (dark ? "#000000" : "#ffffff"),
      dark ? "#000000" : "#ffffff",
    );
    const surface = flattenThemeColor(
      theme["--color-sheet-solid"] ?? theme["--color-card-alt"] ?? screen,
      screen,
    );
    const ink = themeColorWithContrast(
      theme["--color-foreground"] ?? (dark ? "#ffffff" : "#000000"),
      surface,
      4.5,
    );
    const primary = flattenThemeColor(theme["--color-primary"] ?? ink, surface);
    const accentText = themeColorWithContrast(
      theme["--color-primary-text"] ?? primary,
      surface,
      4.5,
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
        4.5,
      ),
      scrim: dark ? "rgba(0,0,0,0.62)" : "rgba(0,0,0,0.38)",
      danger: themeColorWithContrast(theme["--color-danger-foreground"] ?? ink, surface, 4.5),
    };
  }, [theme, themeAppearance]);
}

/** Opaque themed container style; replaces `glassSurfaceStyle(mode)` for overlays. */
export function overlaySurfaceStyle(tokens: GlassModeTokens) {
  return {
    backgroundColor: tokens.tint,
    borderColor: tokens.rimA,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  } as const;
}
