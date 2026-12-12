import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

/**
 * The text-plate color for text drawn on a see-through background, or undefined when that text
 * already has a backing. `scene` text (screen, feed) always needs a plate in glass mode; `pane`
 * text (header, drawer, cards) only when the preset leaves broad surfaces fully clear (Clear).
 * Undefined with glass off, so callers render exactly the solid tree.
 */
export function useGlassTextPlate(surface: "scene" | "pane"): string | undefined {
  const { glassTextScrim, windowGlassPane } = useAppearancePreferences();
  if (glassTextScrim === undefined) return undefined;
  return surface === "scene" || windowGlassPane === 0 ? glassTextScrim : undefined;
}
