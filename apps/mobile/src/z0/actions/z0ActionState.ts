import { getHomeExtraFilters } from "../filters/homeFilterStore";
import { drivingMode } from "./drivingMode";
import { ephemeralPaletteStore } from "./ephemeralPalette";
import { ephemeralSurfaceStore } from "./ephemeralSurface";
import { Z0_ACTION_IDS, type Z0ActionEnv, type Z0AppStateSnapshot } from "./z0ActionTypes";

export function buildStateSnapshot(env: Z0ActionEnv): Z0AppStateSnapshot {
  const base = env.getStateSnapshot?.();
  const activeSurface = ephemeralSurfaceStore.get();
  return {
    themeMode: base?.themeMode ?? "system",
    themeId: base?.themeId ?? "t3-code",
    themeAppearance: base?.themeAppearance ?? "dark",
    ephemeralPalette: ephemeralPaletteStore.get(),
    windowGlass: base?.windowGlass ?? "off",
    windowGlassMaterial: base?.windowGlassMaterial ?? "none",
    windowGlassIntensity: base?.windowGlassIntensity ?? 0.65,
    windowGlassBlurStrength: base?.windowGlassBlurStrength ?? 0.6,
    fontId: base?.fontId ?? "system",
    monoFontId: base?.monoFontId ?? "system",
    baseFontSize: base?.baseFontSize ?? 15,
    codeFontSize: base?.codeFontSize ?? null,
    terminalFontSize: base?.terminalFontSize ?? null,
    settings: base?.settings ?? {},
    filters: getHomeExtraFilters(),
    drivingMode: drivingMode.get(),
    surface: activeSurface
      ? {
          id: activeSurface.id,
          title: activeSurface.title,
          placement: activeSurface.placement,
          height: activeSurface.height,
          collapsed: activeSurface.collapsed,
        }
      : null,
    ...(base?.themeVariables ? { themeVariables: base.themeVariables } : {}),
    availableActions: Z0_ACTION_IDS,
  };
}
