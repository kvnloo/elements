import { useMemo } from "react";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { GlassModeTokens } from "./glassV2";
import { resolveOverlayTokens, type OverlayTokens } from "./overlayTokens";

export { resolveOverlayTokens, type OverlayTokens } from "./overlayTokens";

/**
 * The one source of overlay colours (popover, sheet, menu, dialog). Derived from the ACTIVE app
 * theme, so every overlay is opaque and on-theme in all 10 theme variants. The glass modes
 * (obsidian/vibrant/...) stay as an accent flavour for the dock, never as an overlay surface.
 */
export function useOverlayTokens(): OverlayTokens {
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  return useMemo(
    () => resolveOverlayTokens(theme, themeAppearance === "dark" ? "dark" : "light"),
    [theme, themeAppearance],
  );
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
