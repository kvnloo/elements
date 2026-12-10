import { useMemo } from "react";
import { useResolveClassNames } from "uniwind";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { monogramInk } from "./themeInk";

/**
 * The accent colour a monogram tile's class resolves to, moved just far enough in lightness to
 * read >= 4.5:1 on its own 15% wash over the active theme's surfaces. The `-500` Tailwind accents
 * are fixed hues that measured 2.5-3.2:1 on dark themes.
 */
export function useMonogramInk(textClassName: string): string | undefined {
  const { themeVariables, themeAppearance } = useAppearancePreferences();
  const accent = useResolveClassNames(textClassName).color;
  return useMemo(
    () =>
      typeof accent === "string"
        ? monogramInk(accent, themeVariables, themeAppearance === "dark")
        : undefined,
    [accent, themeVariables, themeAppearance],
  );
}
