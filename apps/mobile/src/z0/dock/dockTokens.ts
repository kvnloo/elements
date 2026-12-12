import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import { LIGHT_EDGE_MIN_CONTRAST, z0EdgeColor } from "../edgeSeparation";

/** Opaque grounds used only when a theme token is translucent and has nothing to flatten onto. */
const GROUND_FALLBACK = { dark: "#0c0c0a", light: "#ffffff" } as const;
const SURFACE_FALLBACK = { dark: "#161816", light: "#f4f3ee" } as const;

/** Geometry shared by every floating pill in the Z0 shell dock and the Thread bottom bar. */
export const DOCK_RADIUS = 22;
export const DOCK_MIN_HEIGHT = 44;
export const DOCK_BORDER_WIDTH = 1;
export const DOCK_SHADOW = {
  shadowColor: "#000",
  shadowOpacity: 0.22,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
} as const;

export interface DockColors {
  /** Flattened `--color-screen`, the page the dock floats over. */
  readonly screen: string;
  /** Flattened `--color-card-alt`, the dock surface. */
  readonly background: string;
  /** Hairline that holds >= 1.5:1 against both the page and the dock surface. */
  readonly border: string;
  /** Top rim; dark lifts it above the hairline, light reuses the hairline. */
  readonly rim: string;
}

/**
 * Main dock colors (ThumbZoneDock), shared so the Thread composer and quick actions match it.
 * `z0EdgeColor` lifts the light edge; dark is lifted here too so both modes hold the same floor.
 */
export function resolveDockColors(theme: MobileThemeVariables, dark: boolean): DockColors {
  const ground = dark ? GROUND_FALLBACK.dark : GROUND_FALLBACK.light;
  const screen = flattenThemeColor(theme["--color-screen"], ground);
  const background = flattenThemeColor(
    theme["--color-card-alt"],
    dark ? SURFACE_FALLBACK.dark : SURFACE_FALLBACK.light,
  );
  const edge = flattenThemeColor(z0EdgeColor(theme, dark, background, screen, 0.16, 0.12), screen);
  const border = themeColorWithContrast(edge, [screen, background], LIGHT_EDGE_MIN_CONTRAST);
  const rim = dark
    ? themeColorWithContrast(
        flattenThemeColor(themeColorWithAlpha(theme["--color-foreground"], 0.24), screen),
        [screen, background],
        LIGHT_EDGE_MIN_CONTRAST,
      )
    : border;
  return { screen, background, border, rim };
}

/** Border and surface for a dock capsule. */
export function dockCapsuleColors(colors: DockColors) {
  return {
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderTopColor: colors.rim,
  };
}

/** Static capsule geometry plus the dock shadow; pair with `dockCapsuleColors`. */
export const DOCK_CAPSULE = {
  borderRadius: DOCK_RADIUS,
  borderWidth: DOCK_BORDER_WIDTH,
  minHeight: DOCK_MIN_HEIGHT,
  ...DOCK_SHADOW,
} as const;
