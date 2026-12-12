import { themeColorToNativeColor, type MobileThemeVariables } from "../../lib/mobileTheme";
import {
  contrast,
  enforceTextContrast,
  minimumTextContrast,
  parse,
  TEXT_CONTRAST_MINIMUM,
  type ContrastAuditOptions,
  type Rgb,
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
  /** Body tint: the one layer painted over the wallpaper at the app root. */
  readonly tint: number;
  /** Broad surfaces (cards, rows, header, drawer, resting panes). 0 in Clear. */
  readonly pane: number;
  /**
   * Compact plate painted only behind text (`glassTextScrim`), never as a full-width slab.
   * Solved so primary text reads over black and white wallpapers. Defaults to `pane`.
   */
  readonly plate?: number;
  /** Pressed / selected / hover tint. Clear holds it at `CLEAR_INTERACTION_MAX`. */
  readonly interaction?: number;
  /** Requested window background blur; 0 when the device cannot blur other windows. */
  readonly blurDp: number;
  readonly mode?: WindowGlassMode;
}

export type WindowGlassAppearance = "light" | "dark";

/**
 * Body tint per preset. The body stays thin so the wallpaper reads through; text gets its
 * contrast from a local scrim instead of thickening the whole window.
 */
export const WINDOW_GLASS_BODY_ALPHA = {
  clear: { dark: 0.14, light: 0.16 },
  prism: { dark: 0.3, light: 0.42 },
  frosted: { dark: 0.46, light: 0.58 },
} as const satisfies Partial<Record<WindowGlassMode, Record<WindowGlassAppearance, number>>>;

export const WINDOW_GLASS_BODY_MIN = 0.2;
export const WINDOW_GLASS_BODY_MAX = 0.58;
export const WINDOW_GLASS_LOCAL_MAX = 0.95;

/** Clear alpha budget: the whole window tint never exceeds this. */
export const CLEAR_TINT_MAX = 0.16;
/** Clear alpha budget: broad surfaces (Home card, rows, header, drawer, resting pane). */
export const CLEAR_BROAD_ALPHA = 0;
/** Clear alpha budget: pressed / selected / hover tint. */
export const CLEAR_INTERACTION_MAX = 0.06;

function finiteOr(value: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function windowGlassBodyAlpha(
  mode: WindowGlassMode | undefined,
  appearance: WindowGlassAppearance,
  requested: number,
): number {
  if (mode === "clear" || mode === "prism" || mode === "frosted") {
    return WINDOW_GLASS_BODY_ALPHA[mode][appearance === "light" ? "light" : "dark"];
  }
  // A malformed request falls back to the thickest see-through body: readable, never NaN.
  const safe = finiteOr(requested, WINDOW_GLASS_BODY_MAX);
  return round2(Math.min(WINDOW_GLASS_BODY_MAX, Math.max(WINDOW_GLASS_BODY_MIN, safe)));
}

/** Local scrim alpha that brings a `body` tint up to an effective `required` coverage. */
export function localScrimAlpha(required: number, body: number): number {
  // Unknown requirement: cover fully. Unknown body: assume none is painted.
  const need = clamp01(finiteOr(required, 1));
  const under = clamp01(finiteOr(body, 0));
  if (need <= under) return 0;
  if (under >= 1) return 0;
  return Math.min(1, (need - under) / (1 - under));
}

/** Coverage of a local scrim stacked on the body tint: 1 - (1 - body)(1 - local). */
export function combinedGlassAlpha(body: number, local: number): number {
  return 1 - (1 - clamp01(finiteOr(body, 0))) * (1 - clamp01(finiteOr(local, 0)));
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
    // Clear alpha budget: thin body, nothing on broad surfaces, a whisper on press/selection.
    return {
      tint: round2(Math.min(CLEAR_TINT_MAX, 0.08 + 0.08 * level)),
      pane: CLEAR_BROAD_ALPHA,
      interaction: CLEAR_INTERACTION_MAX,
      blurDp: 0,
      mode,
    };
  }
  if (blurSupported) {
    const [base, perDepth, pane] = BLURRED_SCRIM[mode];
    return {
      tint: round2(base + perDepth * level),
      pane,
      blurDp: blurStrengthToDp(strength),
      mode,
    };
  }
  const [base, perDepth, pane, diffusion] = FALLBACK_SCRIM[mode];
  return {
    tint: round2(Math.min(0.92, base + perDepth * level + diffusion * strength)),
    pane,
    blurDp: 0,
    mode,
  };
}

// Full-screen backgrounds. Several of them stack on every screen (workspace frame, navigator
// content, page), so any alpha here would compound into an opaque wall. They go fully clear and
// the tint is painted once at the root instead (`windowGlassRootColor`).
const SCENE_VARIABLES = [
  "--color-screen",
  "--color-status-bar",
  "--color-sheet",
  "--color-sheet-solid",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

// Chrome that carries its own text paints the local scrim, not the bare body tint.
const TEXT_CHROME_VARIABLES = ["--color-header", "--color-drawer"] as const satisfies ReadonlyArray<
  keyof MobileThemeVariables
>;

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

// Pressed / selected / hover tints. Clear holds them at the interaction budget; other presets
// keep the pane for selection and leave hover untouched.
const INTERACTION_VARIABLES = [
  "--color-thread-selected",
  "--color-thread-hover",
  "--color-row-hover",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

// Popovers, floating docks, dropdown menus, and sheets stay opaque so underlying text never bleeds through.
const OPAQUE_OVERLAY_VARIABLES = ["--color-card-alt"] as const satisfies ReadonlyArray<
  keyof MobileThemeVariables
>;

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
  if (!channels || channels.some((channel) => !Number.isFinite(channel))) return color;
  // A non-finite alpha keeps the opaque color instead of writing `#112233NaN`.
  if (typeof alpha !== "number" || !Number.isFinite(alpha)) return color;
  return `#${[...channels, Math.round(clamp01(alpha) * 255)]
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
  for (const name of TEXT_CHROME_VARIABLES) {
    next[name] = colorWithAlphaHex(variables[name], plan.pane);
  }
  for (const name of PANE_VARIABLES) next[name] = colorWithAlphaHex(variables[name], plan.pane);
  if (plan.interaction !== undefined) {
    const interaction = Math.min(CLEAR_INTERACTION_MAX, finiteOr(plan.interaction, 0));
    for (const name of INTERACTION_VARIABLES) {
      next[name] = colorWithAlphaHex(variables[name], interaction);
    }
  }
  for (const name of OPAQUE_OVERLAY_VARIABLES) next[name] = colorWithAlphaHex(variables[name], 1);
  next["--color-card-alt"] = colorWithAlphaHex(variables["--color-card-alt"], 1);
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
  return plan ? colorWithAlphaHex(variables["--color-screen"], finiteOr(plan.tint, 1)) : undefined;
}

// Primary text roles drawn straight on the tint. The tint must make these read on their own:
// secondary roles are then nudged toward them (`enforceTextContrast`) rather than thickening the
// glass for every faint label.
const PRIMARY_TEXT_ROLES = [
  "--color-foreground",
  "--color-header-foreground",
  "--color-drawer-foreground",
  "--color-thread-selected-foreground",
] as const satisfies ReadonlyArray<keyof MobileThemeVariables>;

// Without window blur the wallpaper's detail sits right behind the glyphs, so the local scrim
// is held to a higher target instead of thickening the body.
function primaryTextTarget(plan: WindowGlassPlan): number {
  return plan.blurDp > 0 ? TEXT_CONTRAST_MINIMUM : 5.5;
}

function themeAppearanceOf(variables: MobileThemeVariables): WindowGlassAppearance {
  const screen = parse(variables["--color-screen"]);
  if (!screen) return "dark";
  const rgb: Rgb = [screen[0], screen[1], screen[2]];
  return contrast(rgb, [0, 0, 0]) > contrast(rgb, [255, 255, 255]) ? "light" : "dark";
}

/** Alpha of the compact plate behind text: `plate` when solved, else the pane. */
export function windowGlassPlateAlpha(plan: WindowGlassPlan): number {
  return clamp01(finiteOr(plan.plate ?? plan.pane, WINDOW_GLASS_LOCAL_MAX));
}

/** Text plates paint the screen color at the plate alpha. Never used as a full-width slab. */
export function windowGlassTextScrim(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): string | undefined {
  return plan ? colorWithAlphaHex(variables["--color-screen"], windowGlassPlateAlpha(plan)) : undefined;
}

/** Contrast-audit options for a plan: Clear judges text on its compact plate everywhere. */
export function windowGlassAuditOptions(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): ContrastAuditOptions & { glassRootColor?: string; glassTextScrim?: string } {
  return {
    glassRootColor: windowGlassRootColor(variables, plan),
    glassTextScrim: windowGlassTextScrim(variables, plan),
    textPlates: plan?.mode === "clear",
  };
}

function solveSmallest(low: number, reads: (alpha: number) => boolean): number {
  if (reads(low)) return low;
  let high = WINDOW_GLASS_LOCAL_MAX;
  for (let step = 0; step < 16; step += 1) {
    const middle = (low + high) / 2;
    if (reads(middle)) high = middle;
    else low = middle;
  }
  return Math.ceil(high * 100) / 100;
}

/**
 * Holds the body tint at the preset level and solves the smallest scrim that lets primary text
 * read over white and black wallpapers.
 *
 * Clear keeps broad surfaces at 0 and solves only the compact text plate, so the wallpaper reads
 * through rows, cards, the header and the drawer. Other presets keep their solved pane (the
 * plate equals it), unchanged from before.
 */
export function readableWindowGlassPlan(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): WindowGlassPlan | null {
  if (!plan) return null;
  const tint = windowGlassBodyAlpha(plan.mode, themeAppearanceOf(variables), plan.tint);
  const target = primaryTextTarget(plan);
  const pane = clamp01(finiteOr(plan.pane, WINDOW_GLASS_LOCAL_MAX));
  const reads = (candidate: WindowGlassPlan) =>
    minimumTextContrast(
      applyWindowGlass(variables, candidate),
      PRIMARY_TEXT_ROLES,
      windowGlassAuditOptions(variables, candidate),
    ) >= target;
  if (plan.mode === "clear") {
    const base = { ...plan, tint: Math.min(CLEAR_TINT_MAX, tint), pane: CLEAR_BROAD_ALPHA };
    const plate = solveSmallest(0, (alpha) => reads({ ...base, plate: alpha }));
    return { ...base, plate };
  }
  const solved = solveSmallest(pane, (alpha) => reads({ ...plan, tint, pane: alpha, plate: alpha }));
  return { ...plan, tint, pane: solved, plate: solved };
}

export interface ReadableTheme {
  readonly variables: MobileThemeVariables;
  /** The body tint painted over the wallpaper at the root; undefined for a solid window. */
  readonly glassRootColor: string | undefined;
  /** Local scrim for text drawn on clear scene backgrounds; undefined for a solid window. */
  readonly glassTextScrim?: string;
  readonly plan?: WindowGlassPlan | null;
  /** Options to audit `variables` exactly as painted (root tint, text plate, plate model). */
  readonly auditOptions?: ContrastAuditOptions;
}

/** Applies the body tint and local scrim, then nudges every text role to >= 4.5:1. */
export function resolveReadableTheme(
  variables: MobileThemeVariables,
  plan: WindowGlassPlan | null,
): ReadableTheme {
  const readablePlan = readableWindowGlassPlan(variables, plan);
  const options = windowGlassAuditOptions(variables, readablePlan);
  const { glassRootColor, glassTextScrim } = options;
  return {
    variables: enforceTextContrast(applyWindowGlass(variables, readablePlan), options),
    glassRootColor,
    glassTextScrim,
    plan: readablePlan,
    auditOptions: options,
  };
}
