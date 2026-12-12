import { mixHex, type DesktopColors } from "./desktopColors";

/**
 * 5-step Pywal source resolution; first valid step wins and degenerate (black) seeds are
 * rejected from every step: One UI accent, desktop SET_COLORS, Match My Screen, Living Night.
 */
export type PywalSource = "desktop" | "match-screen" | "one-ui-accent" | "living-night";

/**
 * A seed is degenerate when it carries no colour data at all: every channel at or below this
 * (the black Wallpaper Engine swatch). Dark but real seeds (#121212, #1a1a2e) stay usable;
 * neutral vs chromatic is decided separately from luminance. Matches PywalExtractor.kt.
 */
export const DEGENERATE_CHANNEL_MAX = 10;
export const BLACK_ARGB = -16777216;

export const LIVING_NIGHT: DesktopColors = {
  surface: "#0b0c0c",
  onSurface: "#ece6da",
  primary: "#d7b986",
  onPrimary: "#1a1409",
  secondary: "#5ec8d8",
  onSecondary: "#04161a",
  tertiary: "#9a8f7a",
  error: "#e07a6a",
  outline: "#3a3730",
};

export interface PywalInputs {
  /** Android `WallpaperColors` ARGB ints (primary, secondary, tertiary). */
  readonly wallpaperArgb?: ReadonlyArray<number> | null;
  /** `system_accent1_*` tonal steps as #rrggbb, ordered light->dark. */
  readonly oneUiAccent1?: ReadonlyArray<string> | null;
  readonly desktop?: DesktopColors | null;
  /** Colours quantized from an explicit, user-opted screen capture. */
  readonly matchMyScreen?: ReadonlyArray<string> | null;
  readonly matchMyScreenOptIn?: boolean;
}

export interface PywalResult {
  readonly source: PywalSource;
  readonly colors: DesktopColors;
  /** Why earlier steps were skipped, in order, so Settings can answer "why this colour". */
  readonly skipped: ReadonlyArray<string>;
}

export function relativeLuminance(hex: string): number {
  const m = /^#([\da-f]{6})$/iu.exec(hex.trim());
  if (!m) return 0;
  const lin = [0, 2, 4].map((o) => {
    const v = Number.parseInt(m[1]!.slice(o, o + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

export function argbToHex(argb: number): string {
  return `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;
}

export function isDegenerateSeed(hex: string): boolean {
  const m = /^#([\da-f]{6})$/iu.exec(hex.trim());
  if (!m) return true;
  return [0, 2, 4].every(
    (o) => Number.parseInt(m[1]!.slice(o, o + 2), 16) <= DEGENERATE_CHANNEL_MAX,
  );
}

export function isDegenerateWallpaper(argb: ReadonlyArray<number> | null | undefined): boolean {
  if (!argb || argb.length === 0) return true;
  return argb.every((c) => c === BLACK_ARGB || isDegenerateSeed(argbToHex(c)));
}

function fromSeed(seed: string, secondary?: string): DesktopColors {
  const dark = LIVING_NIGHT.surface;
  return {
    surface: mixHex(dark, seed, 0.06),
    onSurface: LIVING_NIGHT.onSurface,
    primary: seed,
    onPrimary: relativeLuminance(seed) > 0.4 ? "#101417" : "#ffffff",
    secondary: secondary ?? LIVING_NIGHT.secondary,
    error: LIVING_NIGHT.error,
    outline: mixHex(dark, seed, 0.25),
  };
}

export function resolvePywal(input: PywalInputs): PywalResult {
  const skipped: string[] = [];
  if (isDegenerateWallpaper(input.wallpaperArgb)) {
    skipped.push("wallpaper seed degenerate (black/empty)");
  }

  const tones = input.oneUiAccent1 ?? [];
  const accent = tones[Math.min(5, tones.length - 1)];
  if (accent && !isDegenerateSeed(accent)) {
    return { source: "one-ui-accent", colors: fromSeed(accent), skipped };
  }
  skipped.push("no usable system_accent1");

  if (input.desktop && !isDegenerateSeed(input.desktop.primary)) {
    return { source: "desktop", colors: input.desktop, skipped };
  }
  skipped.push("no desktop colours");

  if (input.matchMyScreenOptIn && input.matchMyScreen) {
    const seeds = input.matchMyScreen.filter((c) => !isDegenerateSeed(c));
    if (seeds[0]) return { source: "match-screen", colors: fromSeed(seeds[0], seeds[1]), skipped };
    skipped.push("screen capture degenerate");
  } else {
    skipped.push("Match My Screen off");
  }

  return { source: "living-night", colors: LIVING_NIGHT, skipped };
}
