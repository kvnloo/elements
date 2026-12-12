import type { MaterialYouPalettes } from "../../lib/materialYouPalette";
import { desktopColorsToPalette, type DesktopColors } from "./desktopColors";
import { argbToHex, isDegenerateSeed } from "./pywalPipeline";
import { contrast, type Rgb } from "./themeContrastAudit";

export interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

export interface WallpaperPaletteSet {
  readonly light: DesktopColors;
  readonly dark: DesktopColors;
}

export const BODY_SATURATION_MAX = 0.34;
export const ACCENT_SATURATION_MIN = 0.52;
export const ACCENT_SATURATION_MAX = 0.8;
export const SECONDARY_HUE_SHIFT = 24;
// Below this a seed has no hue worth keeping; it stays grey instead of being pushed to 52%.
export const NEUTRAL_SATURATION_MAX = 0.08;
export const TEXT_CONTRAST = 4.5;
export const CONTROL_CONTRAST = 3;

function normalizeSeed(seed: string): string | null {
  const match = /^#?([\da-f]{6})$/iu.exec(seed.trim());
  return match?.[1] ? `#${match[1].toLowerCase()}` : null;
}

function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

export function hexToHsl(hex: string): Hsl {
  const [r, g, b] = rgbOf(hex).map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const sector = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (sector * 60 + 360) % 360, s, l };
}

export function hslToHex({ h, s, l }: Hsl): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hue = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hue < 1
      ? [c, x, 0]
      : hue < 2
        ? [x, c, 0]
        : hue < 3
          ? [0, c, x]
          : hue < 4
            ? [0, x, c]
            : hue < 5
              ? [x, 0, c]
              : [c, 0, x];
  return `#${[r, g, b]
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel + m)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function ratio(first: string, second: string): number {
  return contrast(rgbOf(first), rgbOf(second));
}

/** Walks lightness away from `against` (keeping hue and saturation) until `minimum` holds. */
function withContrast(color: Hsl, against: string, minimum: number, lighter: boolean): string {
  let l = color.l;
  for (let step = 0; step < 100 && ratio(hslToHex({ ...color, l }), against) < minimum; step += 1) {
    const next = Math.min(1, Math.max(0, l + (lighter ? 0.01 : -0.01)));
    if (next === l) break;
    l = next;
  }
  return hslToHex({ ...color, l });
}

/**
 * The one paired light/dark generator every wallpaper source feeds (native WallpaperColors,
 * a picked frame, a desktop seed). Returns null for seeds that carry no colour (black,
 * unparseable), so callers fall through to the next source instead of inventing a hue.
 */
export function generateWallpaperPalettes(seed: string): WallpaperPaletteSet | null {
  const hex = normalizeSeed(seed);
  if (!hex || isDegenerateSeed(hex)) return null;
  const { h, s } = hexToHsl(hex);
  const neutral = s < NEUTRAL_SATURATION_MAX;
  const body = neutral ? 0 : Math.min(s, BODY_SATURATION_MAX);
  const accent = neutral ? 0 : Math.min(ACCENT_SATURATION_MAX, Math.max(ACCENT_SATURATION_MIN, s));
  const secondaryHue = h + SECONDARY_HUE_SHIFT;

  const darkSurface = hslToHex({ h, s: body, l: 0.1 });
  const lightSurface = hslToHex({ h, s: body, l: 0.96 });
  const darkVariant = hslToHex({ h, s: body, l: 0.16 });
  const lightVariant = hslToHex({ h, s: body, l: 0.9 });

  const darkForeground = withContrast(hexToHsl(lightSurface), darkVariant, TEXT_CONTRAST, true);
  const lightForeground = withContrast(hexToHsl(darkSurface), lightVariant, TEXT_CONTRAST, false);
  const darkPrimary = withContrast({ h, s: accent, l: 0.68 }, darkSurface, TEXT_CONTRAST, true);
  const lightPrimary = withContrast({ h, s: accent, l: 0.36 }, lightSurface, TEXT_CONTRAST, false);
  const darkSecondary = withContrast(
    { h: secondaryHue, s: accent, l: 0.68 },
    darkSurface,
    CONTROL_CONTRAST,
    true,
  );
  const lightSecondary = withContrast(
    { h: secondaryHue, s: accent, l: 0.36 },
    lightSurface,
    CONTROL_CONTRAST,
    false,
  );

  return {
    dark: {
      surface: darkSurface,
      surfaceVariant: darkVariant,
      onSurface: darkForeground,
      primary: darkPrimary,
      onPrimary: ratio(darkSurface, darkPrimary) >= TEXT_CONTRAST ? darkSurface : "#000000",
      secondary: darkSecondary,
      onSecondary: ratio(darkSurface, darkSecondary) >= TEXT_CONTRAST ? darkSurface : "#000000",
    },
    light: {
      surface: lightSurface,
      surfaceVariant: lightVariant,
      onSurface: lightForeground,
      primary: lightPrimary,
      onPrimary: ratio(lightSurface, lightPrimary) >= TEXT_CONTRAST ? lightSurface : "#ffffff",
      secondary: lightSecondary,
      onSecondary: ratio(lightSurface, lightSecondary) >= TEXT_CONTRAST ? lightSurface : "#ffffff",
    },
  };
}

export function wallpaperPaletteSetToPalettes(set: WallpaperPaletteSet): MaterialYouPalettes {
  return { light: desktopColorsToPalette(set.light), dark: desktopColorsToPalette(set.dark) };
}

/**
 * Where the wallpaper palette came from. `frame` is a user-picked image and is never reported
 * as automatic detection.
 */
export type WallpaperPaletteSource =
  | "android-wallpaper"
  | "scene-cache"
  | "frame"
  | "system-accent"
  | "fallback";

export interface WallpaperEffectiveGlass {
  readonly body: number;
  readonly local: number;
}

export interface WallpaperPaletteRecord {
  readonly source: WallpaperPaletteSource;
  readonly sceneId?: string;
  readonly acquiredAt: number;
  readonly rawSeed: string | null;
  readonly generatedLight: DesktopColors;
  readonly generatedDark: DesktopColors;
  readonly effectiveGlass: WallpaperEffectiveGlass | null;
  /** What WallpaperManager returned, whether a live wallpaper is up, and which source won. */
  readonly provenance: string;
}

/** What the native peek reports alongside (or instead of) a palette. */
export interface WallpaperDiagnostics {
  readonly isLiveWallpaper: boolean;
  readonly wallpaperComponent: string | null;
  /** `ok`, `degenerate` (all black), `none` (OS returned null) or `unsupported` (< API 27). */
  readonly wallpaperStatus: string;
  readonly wallpaperRaw: readonly string[];
}

export interface WallpaperSourceCandidate {
  readonly seed: string | null;
  readonly acquiredAt: number;
  readonly sceneId?: string;
}

export interface WallpaperSourceInputs {
  /** Fresh Android WallpaperColors primary (ARGB int as hex, or null when the OS gave none). */
  readonly androidWallpaper?: WallpaperSourceCandidate | null;
  /** A palette cached or pushed for the scene currently on screen. */
  readonly sceneCache?: WallpaperSourceCandidate | null;
  /** A frame the user picked from their gallery. */
  readonly frame?: WallpaperSourceCandidate | null;
  /** The system accent (One UI); ignored when it is monochrome. */
  readonly systemAccent?: WallpaperSourceCandidate | null;
  /** Native peek diagnostics; a live wallpaper demotes the static WallpaperColors seed. */
  readonly diagnostics?: WallpaperDiagnostics | null;
  readonly now: number;
}

// Explicit, honestly-labelled last resort when no source carries colour.
export const WALLPAPER_FALLBACK_SEED = "#d7b986";

type CandidateKey = "androidWallpaper" | "sceneCache" | "frame" | "systemAccent";

const SOURCE_ORDER = [
  ["android-wallpaper", "androidWallpaper"],
  ["scene-cache", "sceneCache"],
  ["frame", "frame"],
  ["system-accent", "systemAccent"],
] as const satisfies ReadonlyArray<readonly [WallpaperPaletteSource, CandidateKey]>;

// A live wallpaper (e.g. Wallpaper Engine) leaves WallpaperColors describing a stale static
// image, so the scene-matched cache and the user's imported frame win over it.
const LIVE_SOURCE_ORDER = [
  ["scene-cache", "sceneCache"],
  ["frame", "frame"],
  ["android-wallpaper", "androidWallpaper"],
  ["system-accent", "systemAccent"],
] as const satisfies ReadonlyArray<readonly [WallpaperPaletteSource, CandidateKey]>;

/** One-line provenance for diagnostics: active source, live state, component, raw OS return. */
export function wallpaperProvenance(
  source: WallpaperPaletteSource,
  diagnostics: WallpaperDiagnostics | null | undefined,
): string {
  if (!diagnostics) return `active=${source}; live=unknown; wallpaperManager=unread`;
  const raw = diagnostics.wallpaperRaw.length ? `[${diagnostics.wallpaperRaw.join(",")}]` : "";
  return [
    `active=${source}`,
    `live=${diagnostics.isLiveWallpaper}`,
    `component=${diagnostics.wallpaperComponent ?? "none"}`,
    `wallpaperManager=${diagnostics.wallpaperStatus}${raw}`,
  ].join("; ");
}

/** Picks the first source whose seed yields a palette and records where it came from. */
export function selectWallpaperPalette(
  inputs: WallpaperSourceInputs,
  effectiveGlass: WallpaperEffectiveGlass | null = null,
): WallpaperPaletteRecord {
  const order = inputs.diagnostics?.isLiveWallpaper ? LIVE_SOURCE_ORDER : SOURCE_ORDER;
  for (const [source, key] of order) {
    const candidate = inputs[key];
    if (!candidate?.seed) continue;
    if (source === "system-accent" && hexToHslSafe(candidate.seed).s < NEUTRAL_SATURATION_MAX) {
      continue;
    }
    if (source === "scene-cache" && !candidate.sceneId) continue;
    const generated = generateWallpaperPalettes(candidate.seed);
    if (!generated) continue;
    return {
      source,
      ...(candidate.sceneId ? { sceneId: candidate.sceneId } : {}),
      acquiredAt: candidate.acquiredAt,
      rawSeed: normalizeSeed(candidate.seed),
      generatedLight: generated.light,
      generatedDark: generated.dark,
      effectiveGlass,
      provenance: wallpaperProvenance(source, inputs.diagnostics),
    };
  }
  const fallback = generateWallpaperPalettes(WALLPAPER_FALLBACK_SEED)!;
  return {
    source: "fallback",
    acquiredAt: inputs.now,
    rawSeed: null,
    generatedLight: fallback.light,
    generatedDark: fallback.dark,
    effectiveGlass,
    provenance: wallpaperProvenance("fallback", inputs.diagnostics),
  };
}

function hexToHslSafe(seed: string): Hsl {
  const hex = normalizeSeed(seed);
  return hex ? hexToHsl(hex) : { h: 0, s: 0, l: 0 };
}

/** Android `WallpaperColors` hands back ARGB ints; this keeps the raw swatch as a seed. */
export function argbSeed(argb: number | null | undefined): string | null {
  if (argb === null || argb === undefined || !Number.isFinite(argb)) return null;
  return argbToHex(argb);
}

/**
 * The raw swatch the native extractor reports: the dominant colour, or the accent swatch when
 * the dominant one is grey. Older payloads without `seed` fall back to their primary.
 */
export function seedFromDesktopColorsJson(json: string | null): string | null {
  if (!json) return null;
  try {
    const record = JSON.parse(json) as Record<string, unknown>;
    const read = (value: unknown) => (typeof value === "string" ? normalizeSeed(value) : null);
    const seed = read(record.seed);
    const accent = read(record.accentSeed);
    if (seed && accent && hexToHsl(seed).s < NEUTRAL_SATURATION_MAX) {
      return hexToHsl(accent).s >= NEUTRAL_SATURATION_MAX ? accent : seed;
    }
    return seed ?? read(record.primary) ?? read(record.mPrimary);
  } catch {
    return null;
  }
}

/** Native extractor tag -> honest provenance: a gallery pick is a frame, never automatic. */
export function sourceFromDesktopColorsJson(json: string | null): WallpaperPaletteSource | null {
  if (!json) return null;
  try {
    const record = JSON.parse(json) as Record<string, unknown>;
    if (record.source === "wallpaper_manager") return "android-wallpaper";
    if (record.source === "image_quantize") return "frame";
    return null;
  } catch {
    return null;
  }
}

/** Diagnostics from a native peek payload; null for payloads that predate them. */
export function wallpaperDiagnosticsFromJson(json: string | null): WallpaperDiagnostics | null {
  if (!json) return null;
  try {
    const record = JSON.parse(json) as Record<string, unknown>;
    if (typeof record.isLiveWallpaper !== "boolean") return null;
    return {
      isLiveWallpaper: record.isLiveWallpaper,
      wallpaperComponent:
        typeof record.wallpaperComponent === "string" ? record.wallpaperComponent : null,
      wallpaperStatus: typeof record.wallpaperStatus === "string" ? record.wallpaperStatus : "ok",
      wallpaperRaw: Array.isArray(record.wallpaperRaw)
        ? record.wallpaperRaw.filter((value): value is string => typeof value === "string")
        : [],
    };
  } catch {
    return null;
  }
}

export const WALLPAPER_REFRESH_MIN_MS = 30_000;

/** Lets a refresh through at most once per `intervalMs`; forced refreshes (new events) bypass. */
export function createRefreshGate(intervalMs = WALLPAPER_REFRESH_MIN_MS) {
  let last = Number.NEGATIVE_INFINITY;
  return (now: number, force = false): boolean => {
    if (!force && now - last < intervalMs) return false;
    last = now;
    return true;
  };
}

export interface WallpaperPaletteTracker {
  readonly current: () => WallpaperPaletteRecord;
  /** WallpaperColors read or pushed by the OS; null when it reported no usable seed. */
  readonly androidColors: (json: string | null, now: number) => WallpaperPaletteRecord;
  /** A payload from the saved Desktop slot; only extractor-tagged payloads count as wallpaper. */
  readonly savedColors: (json: string | null, now: number) => WallpaperPaletteRecord;
  readonly systemAccent: (seed: string | null, now: number) => WallpaperPaletteRecord;
  readonly sceneColors: (sceneId: string, seed: string, now: number) => WallpaperPaletteRecord;
}

/** Keeps the latest candidate per source and re-resolves the record after every event. */
export function createWallpaperPaletteTracker(now: number): WallpaperPaletteTracker {
  const inputs: { -readonly [K in keyof WallpaperSourceInputs]: WallpaperSourceInputs[K] } = {
    now,
  };
  let record = selectWallpaperPalette(inputs);
  const update = (at: number) => {
    inputs.now = at;
    record = selectWallpaperPalette(inputs);
    return record;
  };
  return {
    current: () => record,
    androidColors: (json, at) => {
      const seed = seedFromDesktopColorsJson(json);
      inputs.androidWallpaper = seed ? { seed, acquiredAt: at } : null;
      inputs.diagnostics = wallpaperDiagnosticsFromJson(json) ?? inputs.diagnostics;
      return update(at);
    },
    savedColors: (json, at) => {
      const source = sourceFromDesktopColorsJson(json);
      const seed = seedFromDesktopColorsJson(json);
      if (source === "frame") inputs.frame = seed ? { seed, acquiredAt: at } : null;
      else if (source === "android-wallpaper") {
        inputs.androidWallpaper = seed ? { seed, acquiredAt: at } : null;
      }
      return update(at);
    },
    systemAccent: (seed, at) => {
      inputs.systemAccent = seed ? { seed, acquiredAt: at } : null;
      return update(at);
    },
    sceneColors: (sceneId, seed, at) => {
      inputs.sceneCache = { seed, sceneId, acquiredAt: at };
      return update(at);
    },
  };
}

const WALLPAPER_SOURCE_LABELS: Record<WallpaperPaletteSource, string> = {
  "android-wallpaper": "system wallpaper",
  "scene-cache": "scene cache",
  frame: "imported frame",
  "system-accent": "system accent",
  fallback: "fallback",
};

/** Honest provenance label: an imported frame is never described as automatic detection. */
export function wallpaperSourceLabel(source: WallpaperPaletteSource): string {
  return WALLPAPER_SOURCE_LABELS[source];
}
