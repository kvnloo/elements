import { themeColorToNativeColor, type MobileThemeVariables } from "../../lib/mobileTheme";
import {
  enforceTextContrast,
  minimumTextContrast,
  TEXT_CONTRAST_MINIMUM,
} from "./themeContrastAudit";

/**
 * See-through app background (Android): the wallpaper, live wallpapers included, shows behind
 * the app the way a translucent Hyprland window shows the desktop.
 */
export type WindowGlassMode = "off" | "clear" | "frosted" | "milk" | "smoke" | "prism";

export const WINDOW_GLASS_MODES: ReadonlyArray<WindowGlassMode> = [
  "off",
  "clear",
  "frosted",
  "milk",
  "smoke",
  "prism",
];

/** Canonical user-facing labels shared across Appearance UI, Settings subtitle, slash, and voice. */
export const WINDOW_GLASS_LABELS: Readonly<Record<WindowGlassMode, string>> = {
  off: "Solid",
  clear: "Clear",
  frosted: "Frost",
  milk: "Blurry",
  smoke: "Smoke",
  prism: "Liquid",
};

const WINDOW_GLASS_ALIASES: Readonly<Record<string, WindowGlassMode>> = {
  off: "off",
  solid: "off",
  none: "off",
  opaque: "off",
  clear: "clear",
  frosted: "frosted",
  frost: "frosted",
  milk: "milk",
  blurry: "milk",
  blur: "milk",
  smoke: "smoke",
  prism: "prism",
  liquid: "prism",
};

export function windowGlassLabel(mode: WindowGlassMode): string {
  return WINDOW_GLASS_LABELS[mode];
}

/** Parses either a canonical UI label (Blurry, Liquid, Frost, Solid) or a stored key (milk, prism). */
export function parseWindowGlassMode(value: unknown): WindowGlassMode | null {
  if (typeof value !== "string") return null;
  return WINDOW_GLASS_ALIASES[value.trim().toLowerCase()] ?? null;
}

export type ElementalMaterial = "none" | "water" | "quartz" | "slate" | "basalt" | "limestone";

export const ELEMENTAL_MATERIALS: ReadonlyArray<ElementalMaterial> = [
  "none",
  "water",
  "quartz",
  "slate",
  "basalt",
  "limestone",
];

export const DEFAULT_WINDOW_GLASS_INTENSITY = 0.65;

export interface WindowGlassPlan {
  /** Opacity of the one tint layer painted over the wallpaper at the app root. */
  readonly tint: number;
  /** Opacity of panes (cards, the thread canvas) on top of that tint. */
  readonly pane: number;
  /** Requested window background blur; 0 when the device cannot blur other windows. */
  readonly blurDp: number;
}

const MIN_INTENSITY = 0.15;
const MAX_INTENSITY = 1;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeWindowGlassMode(value: unknown): WindowGlassMode {
  return value === "clear" ||
    value === "frosted" ||
    value === "milk" ||
    value === "smoke" ||
    value === "prism"
    ? value
    : "off";
}

export function normalizeElementalMaterial(value: unknown): ElementalMaterial {
  return value === "water" ||
    value === "quartz" ||
    value === "slate" ||
    value === "basalt" ||
    value === "limestone"
    ? value
    : "none";
}

export function normalizeWindowGlassIntensity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_WINDOW_GLASS_INTENSITY;
  return round2(Math.min(MAX_INTENSITY, Math.max(MIN_INTENSITY, value)));
}

export const DEFAULT_WINDOW_GLASS_BLUR_STRENGTH = 0.6;
export const MAX_WINDOW_GLASS_BLUR_DP = 64;

/** Blur strength is independent of glass depth: 0..1 in 5% steps. */
export function normalizeWindowGlassBlurStrength(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_WINDOW_GLASS_BLUR_STRENGTH;
  }
  return Math.round(Math.min(1, Math.max(0, value)) * 20) / 20;
}

export function blurStrengthToDp(strength: number): number {
  return Math.round(normalizeWindowGlassBlurStrength(strength) * MAX_WINDOW_GLASS_BLUR_DP);
}

// Base scrim per mode when the OS cannot blur: [tint base, tint per depth, pane, extra tint at
// full blur strength]. The extra tint is the optical diffusion that makes the slider visible
// even when `blurDp` is 0.
const FALLBACK_SCRIM = {
  frosted: [0.4, 0.26, 0.28, 0.22],
  milk: [0.4, 0.26, 0.34, 0.26],
  smoke: [0.46, 0.28, 0.36, 0.2],
  prism: [0.26, 0.24, 0.24, 0.18],
} as const;
const BLURRED_SCRIM = {
  frosted: [0.28, 0.24, 0.28],
  milk: [0.3, 0.24, 0.34],
  smoke: [0.4, 0.28, 0.36],
  prism: [0.18, 0.22, 0.24],
} as const;

export function resolveWindowGlassPlan(
  mode: WindowGlassMode,
  blurSupported: boolean,
  intensity = DEFAULT_WINDOW_GLASS_INTENSITY,
  blurStrength = DEFAULT_WINDOW_GLASS_BLUR_STRENGTH,
): WindowGlassPlan | null {
  if (mode === "off") return null;
  const level = normalizeWindowGlassIntensity(intensity);
  const strength = normalizeWindowGlassBlurStrength(blurStrength);

  if (mode === "clear") {
    return { tint: round2(0.24 + 0.28 * level), pane: 0.24, blurDp: 0 };
  }
  if (blurSupported) {
    const [base, perDepth, pane] = BLURRED_SCRIM[mode];
    return {
      tint: round2(base + perDepth * level),
      pane,
      blurDp: blurStrengthToDp(strength),
    };
  }
  const [base, perDepth, pane, diffusion] = FALLBACK_SCRIM[mode];
  return {
    tint: round2(Math.min(0.92, base + perDepth * level + diffusion * strength)),
    pane,
    blurDp: 0,
  };
}

// Full-screen backgrounds. Several of them stack on every screen (workspace frame, navigator
// content, page), so any alpha here would compound into an opaque wall. They go fully clear and
// the tint is painted once at the root instead (`windowGlassRootColor`).
const SCENE_VARIABLES = [
  "--color-screen",
  "--color-header",
  "--color-drawer",
  "--color-status-bar",
  "--color-sheet",
  "--color-sheet-solid",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

// Panes on top of the tint: the glass panels the content sits on.
// `--color-card-alt` is intentionally excluded: upstream menus, popovers, dialogs, and action
// sheets (Plane C overlays) assume `--color-card-alt` is opaque so scrolling rows never bleed through.
const PANE_VARIABLES = [
  "--color-thread-canvas",
  "--color-card",
  "--color-grouped-card",
  "--color-thread-selected",
  "--color-sidebar-search",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

// Popovers, floating docks, dropdown menus, and sheets stay opaque so underlying text never bleeds through.
// `--color-overlay-solid` is the overlay base: derived from the solid sheet before glass clears it.
const OPAQUE_OVERLAY_VARIABLES = [
  "--color-card-alt",
  "--color-overlay-solid",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

/**
 * `#RRGGBBAA`, the form runtime-scoped Uniwind variables accept (as Material You uses);
 * `rgba()` strings are ignored there and the compiled opaque theme color wins.
 */
export function colorWithAlphaHex(color: string, alpha: number): string {
  const native = themeColorToNativeColor(color).trim();
  const hex = /^#([\da-f]{6})(?:[\da-f]{2})?$/iu.exec(native)?.[1];
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/iu.exec(native);
  const channels = hex
    ? [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
    : rgb
      ? [rgb[1], rgb[2], rgb[3]].map((channel) => Math.round(Number(channel)))
      : null;
  if (!channels) return color;
  return `#${[...channels, Math.round(Math.min(1, Math.max(0, alpha)) * 255)]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function applyWindowGlass(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): MobileThemeVariables {
  if (!plan) return variables;
  const next: Record<string, string> = { ...variables };
  for (const name of SCENE_VARIABLES) next[name] = colorWithAlphaHex(variables[name], 0);
  for (const name of PANE_VARIABLES) next[name] = colorWithAlphaHex(variables[name], plan.pane);
  for (const name of OPAQUE_OVERLAY_VARIABLES) next[name] = colorWithAlphaHex(variables[name], 1);
  return next as MobileThemeVariables;
}

/**
 * Aligns the default `elements` mobile theme accent with the brand gold (`#D7B986` dark,
 * WCAG-AA bronze `#7C5D1E` light) so the wordmark dots and interactive controls share one hue.
 */
export function applyElementsBrandAccent(
  variables: MobileThemeVariables,
  appearance: "light" | "dark",
): MobileThemeVariables {
  const accent = appearance === "dark" ? "#d7b986" : "#7c5d1e";
  const accentFg = appearance === "dark" ? "#111111" : "#ffffff";
  return {
    ...variables,
    "--color-primary": accent,
    "--color-primary-foreground": accentFg,
    "--color-primary-text": accent,
    "--color-update": accent,
    "--color-update-foreground": accent,
  };
}

/** The single tint layer over the wallpaper, from the theme's own screen color. */
export function windowGlassRootColor(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): string | undefined {
  return plan ? colorWithAlphaHex(variables["--color-screen"], plan.tint) : undefined;
}

// Primary text roles drawn straight on the tint. The tint must make these read on their own:
// secondary roles are then nudged toward them (`enforceTextContrast`) rather than thickening the
// glass for every faint label.
const PRIMARY_TEXT_ROLES = [
  "--color-foreground",
  "--color-header-foreground",
  "--color-drawer-foreground",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

/**
 * Keep Clear/Prism genuinely see-through (AA 4.5:1) while blurred or denser tints preserve higher headroom.
 */
function primaryTextTarget(plan: WindowGlassPlan): number {
  return plan.blurDp > 0 || plan.tint < 0.52 ? TEXT_CONTRAST_MINIMUM : 5.5;
}

/**
 * Raises the tint just enough for primary text over white/black wallpapers,
 * keeping the mode's requested tint as the floor.
 */
export function readableWindowGlassPlan(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): WindowGlassPlan | null {
  if (!plan) return null;
  const target = primaryTextTarget(plan);
  const reads = (tint: number) => {
    const candidate = { ...plan, tint };
    return (
      minimumTextContrast(applyWindowGlass(variables, candidate), PRIMARY_TEXT_ROLES, {
        glassRootColor: windowGlassRootColor(variables, candidate),
      }) >= target
    );
  };
  if (reads(plan.tint)) return plan;
  let low = plan.tint;
  let high = 1;
  for (let step = 0; step < 16; step += 1) {
    const middle = (low + high) / 2;
    if (reads(middle)) high = middle;
    else low = middle;
  }
  return { ...plan, tint: Math.ceil(high * 100) / 100 };
}

export interface ReadableTheme {
  readonly variables: MobileThemeVariables;
  /** The tint painted over the wallpaper at the root; undefined for a solid window. */
  readonly glassRootColor: string | undefined;
}

/** Applies readable glass tint and nudges every text role to >= 4.5:1 across wallpapers. */
export function resolveReadableTheme(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): ReadableTheme {
  const readablePlan = readableWindowGlassPlan(variables, plan);
  const glassRootColor = windowGlassRootColor(variables, readablePlan);
  return {
    variables: enforceTextContrast(applyWindowGlass(variables, readablePlan), { glassRootColor }),
    glassRootColor,
  };
}
