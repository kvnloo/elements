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
// HSL saturation explodes near black, so neutrality also needs real chroma (max - min channel).
export const NEUTRAL_CHROMA_MAX = 0.04;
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

/**
 * Grey vs chromatic, judged on chroma and saturation and never on luminance: #121212 is a
 * neutral dark seed, #1a1a2e a chromatic one. Unparseable seeds count as neutral.
 */
export function isNeutralSeed(seed: string): boolean {
  const hex = normalizeSeed(seed);
  if (!hex) return true;
  const channels = rgbOf(hex);
  const chroma = (Math.max(...channels) - Math.min(...channels)) / 255;
  return chroma < NEUTRAL_CHROMA_MAX || hexToHsl(hex).s < NEUTRAL_SATURATION_MAX;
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
 * a picked image, a desktop seed). Returns null only for seeds that carry no colour data (black,
 * unparseable); dark seeds are valid, and neutral ones stay grey instead of gaining a hue.
 */
export function generateWallpaperPalettes(seed: string): WallpaperPaletteSet | null {
  const hex = normalizeSeed(seed);
  if (!hex || isDegenerateSeed(hex)) return null;
  const { h, s } = hexToHsl(hex);
  const neutral = isNeutralSeed(hex);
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
 * Where the wallpaper palette came from. `manual-image` is a user-picked image and is never
 * reported as automatic detection. `android-wallpaper` is what WallpaperManager reports; under a
 * live wallpaper it is metadata, not the current frame, so the record carries `stale`.
 */
export type WallpaperPaletteSource =
  | "manual-image"
  | "android-wallpaper"
  | "system-accent"
  | "fallback";

/**
 * What the user asked for. `desktop`: the saved Desktop slot holds desktop/extracted colours
 * (existing semantics). `manual-image`: a picked image stays authoritative until replaced or
 * cleared. `follow-wallpaper`: automatic tracking only.
 */
export type WallpaperIntent = "desktop" | "manual-image" | "follow-wallpaper";

export interface WallpaperEffectiveGlass {
  readonly body: number;
  readonly local: number;
}

export interface WallpaperPaletteRecord {
  readonly source: WallpaperPaletteSource;
  readonly intent: WallpaperIntent;
  /**
   * True when the winning seed is Android-reported metadata while a live wallpaper runs: it
   * describes a static preview, not what is on screen.
   */
  readonly stale: boolean;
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
}

export interface WallpaperSourceInputs {
  /** Android WallpaperColors primary (or null when the OS gave none). */
  readonly androidWallpaper?: WallpaperSourceCandidate | null;
  /** An image the user picked; only ever set or cleared by the user's own actions. */
  readonly manualImage?: WallpaperSourceCandidate | null;
  /** The system accent (One UI); ignored when it is monochrome. */
  readonly systemAccent?: WallpaperSourceCandidate | null;
  /** Native peek diagnostics from the latest event; a live wallpaper marks Android seeds stale. */
  readonly diagnostics?: WallpaperDiagnostics | null;
  /** Defaults to `manual-image` when a manual image is present, else `follow-wallpaper`. */
  readonly intent?: WallpaperIntent;
  readonly now: number;
}

// Explicit, honestly-labelled last resort when no source carries colour.
export const WALLPAPER_FALLBACK_SEED = "#d7b986";

type CandidateKey = "androidWallpaper" | "manualImage" | "systemAccent";

const AUTOMATIC_ORDER = [
  ["android-wallpaper", "androidWallpaper"],
  ["system-accent", "systemAccent"],
] as const satisfies ReadonlyArray<readonly [WallpaperPaletteSource, CandidateKey]>;

// A picked image outranks every automatic source, static or live; wallpaper events never touch it.
const MANUAL_FIRST_ORDER = [
  ["manual-image", "manualImage"],
  ...AUTOMATIC_ORDER,
] as const satisfies ReadonlyArray<readonly [WallpaperPaletteSource, CandidateKey]>;

/** Effective intent: an explicit one wins; otherwise a picked image means manual-image. */
export function resolveWallpaperIntent(inputs: WallpaperSourceInputs): WallpaperIntent {
  return inputs.intent ?? (inputs.manualImage?.seed ? "manual-image" : "follow-wallpaper");
}

/** One-line provenance for diagnostics: active source, live state, component, raw OS return. */
export function wallpaperProvenance(
  source: WallpaperPaletteSource,
  diagnostics: WallpaperDiagnostics | null | undefined,
  stale = false,
): string {
  const active = `active=${source}${stale ? " (stale)" : ""}`;
  if (!diagnostics) return `${active}; live=unknown; wallpaperManager=unread`;
  const raw = diagnostics.wallpaperRaw.length ? `[${diagnostics.wallpaperRaw.join(",")}]` : "";
  return [
    active,
    `live=${diagnostics.isLiveWallpaper}`,
    `component=${diagnostics.wallpaperComponent ?? "none"}`,
    `wallpaperManager=${diagnostics.wallpaperStatus}${raw}`,
  ].join("; ");
}

/** Picks the first source (in intent order) whose seed yields a palette, and says where from. */
export function selectWallpaperPalette(
  inputs: WallpaperSourceInputs,
  effectiveGlass: WallpaperEffectiveGlass | null = null,
): WallpaperPaletteRecord {
  const intent = resolveWallpaperIntent(inputs);
  const order = intent === "follow-wallpaper" ? AUTOMATIC_ORDER : MANUAL_FIRST_ORDER;
  for (const [source, key] of order) {
    const candidate = inputs[key];
    if (!candidate?.seed) continue;
    if (source === "system-accent" && isNeutralSeed(candidate.seed)) continue;
    const generated = generateWallpaperPalettes(candidate.seed);
    if (!generated) continue;
    const stale = source === "android-wallpaper" && inputs.diagnostics?.isLiveWallpaper === true;
    return {
      source,
      intent,
      stale,
      acquiredAt: candidate.acquiredAt,
      rawSeed: normalizeSeed(candidate.seed),
      generatedLight: generated.light,
      generatedDark: generated.dark,
      effectiveGlass,
      provenance: wallpaperProvenance(source, inputs.diagnostics, stale),
    };
  }
  const fallback = generateWallpaperPalettes(WALLPAPER_FALLBACK_SEED)!;
  return {
    source: "fallback",
    intent,
    stale: false,
    acquiredAt: inputs.now,
    rawSeed: null,
    generatedLight: fallback.light,
    generatedDark: fallback.dark,
    effectiveGlass,
    provenance: wallpaperProvenance("fallback", inputs.diagnostics),
  };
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
    const parsed = JSON.parse(json) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const read = (value: unknown) => (typeof value === "string" ? normalizeSeed(value) : null);
    const seed = read(record.seed);
    const accent = read(record.accentSeed);
    if (seed && accent && isNeutralSeed(seed)) {
      return isNeutralSeed(accent) ? seed : accent;
    }
    return seed ?? read(record.primary) ?? read(record.mPrimary);
  } catch {
    return null;
  }
}

/**
 * Native extractor tag -> honest provenance: a gallery pick is a manual image, never automatic.
 * Legacy `frame` tags read as manual-image; untagged (dotfiles) payloads are not wallpaper.
 */
export function sourceFromDesktopColorsJson(json: string | null): WallpaperPaletteSource | null {
  if (!json) return null;
  try {
    const record = JSON.parse(json) as unknown;
    if (record === null || typeof record !== "object") return null;
    const tag = (record as Record<string, unknown>).source;
    if (tag === "wallpaper_manager") return "android-wallpaper";
    if (tag === "image_quantize" || tag === "frame") return "manual-image";
    return null;
  } catch {
    return null;
  }
}

/** Diagnostics from a native peek payload; null for payloads that predate them. */
export function wallpaperDiagnosticsFromJson(json: string | null): WallpaperDiagnostics | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (parsed === null || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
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

/**
 * Throttles *polling* (resume/focus peeks) to once per `intervalMs`. Explicit OS change events
 * never go through it: their payload is consumed directly.
 */
export function createRefreshGate(intervalMs = WALLPAPER_REFRESH_MIN_MS) {
  let last = Number.NEGATIVE_INFINITY;
  return (now: number, force = false): boolean => {
    if (!Number.isFinite(now)) return false;
    if (!force && now - last < intervalMs) return false;
    last = now;
    return true;
  };
}

export interface WallpaperPaletteTracker {
  readonly current: () => WallpaperPaletteRecord;
  /**
   * WallpaperColors read or pushed by the OS (peek payload). Replaces the Android seed and the
   * diagnostics wholesale (null clears both); never touches a manually picked image.
   */
  readonly androidColors: (json: string | null, now: number) => WallpaperPaletteRecord;
  /**
   * A payload from the saved Desktop slot. An image pick sets the manual image; any other
   * replacement (system extraction, dotfiles push, clear) ends manual-image intent.
   */
  readonly savedColors: (json: string | null, now: number) => WallpaperPaletteRecord;
  readonly systemAccent: (seed: string | null, now: number) => WallpaperPaletteRecord;
  /** Explicitly drop the picked image and go back to following the wallpaper. */
  readonly clearManualImage: (now: number) => WallpaperPaletteRecord;
}

/** Keeps the latest candidate per source and re-resolves the record after every event. */
export function createWallpaperPaletteTracker(now: number): WallpaperPaletteTracker {
  const inputs: { -readonly [K in keyof WallpaperSourceInputs]: WallpaperSourceInputs[K] } = {
    now: Number.isFinite(now) ? now : 0,
  };
  // A NaN/Infinity clock reading must never become a candidate timestamp.
  const stamp = (at: number) => (Number.isFinite(at) ? at : inputs.now);
  let record = selectWallpaperPalette(inputs);
  const update = (at: number) => {
    inputs.now = Number.isFinite(at) ? at : inputs.now;
    record = selectWallpaperPalette(inputs);
    return record;
  };
  return {
    current: () => record,
    androidColors: (json, at) => {
      const seed = seedFromDesktopColorsJson(json);
      inputs.androidWallpaper = seed ? { seed, acquiredAt: stamp(at) } : null;
      inputs.diagnostics = wallpaperDiagnosticsFromJson(json);
      return update(at);
    },
    savedColors: (json, at) => {
      const source = sourceFromDesktopColorsJson(json);
      const seed = seedFromDesktopColorsJson(json);
      if (source === "manual-image" && seed) {
        inputs.manualImage = { seed, acquiredAt: stamp(at) };
        inputs.intent = "manual-image";
      } else {
        // Explicit Desktop-slot replacement (system extraction, dotfiles push) ends the pick;
        // the Desktop theme owns those colours. A cleared slot means follow the wallpaper.
        inputs.manualImage = null;
        if (source === "android-wallpaper") {
          inputs.androidWallpaper = seed ? { seed, acquiredAt: stamp(at) } : null;
        }
        inputs.intent = json ? "desktop" : "follow-wallpaper";
      }
      return update(at);
    },
    systemAccent: (seed, at) => {
      inputs.systemAccent = seed ? { seed, acquiredAt: stamp(at) } : null;
      return update(at);
    },
    clearManualImage: (at) => {
      inputs.manualImage = null;
      inputs.intent = "follow-wallpaper";
      return update(at);
    },
  };
}

const WALLPAPER_SOURCE_LABELS: Record<WallpaperPaletteSource, string> = {
  "manual-image": "picked image",
  "android-wallpaper": "system wallpaper",
  "system-accent": "system accent",
  fallback: "fallback",
};

/**
 * Honest provenance label: a picked image is never described as automatic detection, and
 * Android metadata under a live wallpaper says it may be stale.
 */
export function wallpaperSourceLabel(source: WallpaperPaletteSource, stale = false): string {
  const label = WALLPAPER_SOURCE_LABELS[source] ?? WALLPAPER_SOURCE_LABELS.fallback;
  return stale ? `${label}, may be stale (live wallpaper)` : label;
}

export interface WallpaperEventControllerDeps {
  readonly tracker: WallpaperPaletteTracker;
  /** Native one-shot read; may resolve `null` (no change) or reject (module gone). */
  readonly peek: () => Promise<string | null>;
  readonly publish: (record: WallpaperPaletteRecord) => void;
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly intervalMs?: number;
}

export interface WallpaperEventController {
  /** Native `onWallpaperColorsChanged`: the payload is authoritative and supersedes pending peeks. */
  readonly wallpaperEvent: (json: string | null) => void;
  /** Native Desktop-slot event (pick, extraction, dotfiles push). */
  readonly desktopEvent: (json: string | null) => void;
  /** Unconditional one-shot read (startup). */
  readonly peekNow: () => void;
  /** Throttled resume/focus poll with a single trailing read. */
  readonly poll: () => void;
  readonly dispose: () => void;
}

/**
 * Orders wallpaper samples. Every event or peek takes a generation; a peek that resolves after
 * a newer event or peek is dropped, so an older WallpaperManager read never overwrites a newer
 * payload. Only polling is throttled; events always apply.
 */
export function createWallpaperEventController(
  deps: WallpaperEventControllerDeps,
): WallpaperEventController {
  const gate = createRefreshGate(deps.intervalMs);
  let disposed = false;
  let generation = 0;
  let trailing: unknown = null;
  const applyAndroid = (json: string | null) => {
    if (!disposed) deps.publish(deps.tracker.androidColors(json, deps.now()));
  };
  const peekNow = () => {
    if (disposed) return;
    const token = ++generation;
    let pending: Promise<string | null>;
    try {
      pending = deps.peek();
    } catch {
      return;
    }
    pending
      .then((json) => {
        if (disposed || token !== generation || json === null) return;
        applyAndroid(json);
      })
      .catch(() => {
        // Activity destroyed / module gone mid-request: keep the last good record.
      });
  };
  return {
    wallpaperEvent: (json) => {
      if (disposed) return;
      generation += 1;
      applyAndroid(json);
    },
    desktopEvent: (json) => {
      if (!disposed) deps.publish(deps.tracker.savedColors(json, deps.now()));
    },
    peekNow: () => {
      gate(deps.now(), true);
      peekNow();
    },
    poll: () => {
      if (disposed) return;
      if (gate(deps.now())) {
        peekNow();
        return;
      }
      if (trailing !== null) return;
      trailing = deps.setTimer(() => {
        trailing = null;
        if (!disposed && gate(deps.now(), true)) peekNow();
      }, deps.intervalMs ?? WALLPAPER_REFRESH_MIN_MS);
    },
    dispose: () => {
      disposed = true;
      if (trailing !== null) deps.clearTimer(trailing);
      trailing = null;
    },
  };
}
