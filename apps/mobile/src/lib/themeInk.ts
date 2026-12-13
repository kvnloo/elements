import {
  RENDERED_TEXT_CONTRAST,
  flattenThemeColor,
  themeAccentWithContrast,
  themeColorWithAlpha,
  themeColorContrastRatio,
  themeColorWithContrast,
} from "./mobileTheme.ts";

/**
 * Guaranteed-contrast ink for the small colour pairs that are NOT plain theme tokens: tinted
 * monogram badges, solid buttons (enabled and disabled) and the native Clerk sheet. Every helper
 * derives from the ACTIVE theme variables and is verified >= 5.0:1 in all 10 themes by
 * themeInk.test.ts, so a surface never inherits a pair that only works in one theme.
 */

type ThemeVars = Readonly<Record<string, string | undefined>>;

export const MIN_INK_CONTRAST = RENDERED_TEXT_CONTRAST;

// Last-resort fallbacks for a theme map missing a role; real themes always define them.
const BLACK = "oklch(0 0 0)";
const WHITE = "oklch(1 0 0)";

/** Opaque surfaces a badge or button can sit on, in the order the app paints them. */
const SURFACE_VARIABLES = [
  "--color-screen",
  "--color-card",
  "--color-grouped-card",
  "--color-card-alt",
  "--color-sheet-solid",
  "--color-overlay-solid",
] as const;

function pick(theme: ThemeVars, name: string, fallback: string): string {
  return theme[name] ?? fallback;
}

export function themeSurfaces(theme: ThemeVars, dark: boolean): ReadonlyArray<string> {
  const base = dark ? BLACK : WHITE;
  const screen = flattenThemeColor(pick(theme, "--color-screen", base), base);
  return SURFACE_VARIABLES.map((name) => flattenThemeColor(pick(theme, name, screen), screen));
}

/** The 15% accent wash a project monogram paints over `surface`. */
export const MONOGRAM_TINT_ALPHA = 0.15;

/**
 * Monogram badge text: the project accent moved only as far in lightness as needed so it reads
 * >= 5.0:1 on its own tinted background over every surface the badge can be drawn on.
 */
export function monogramInk(accent: string, theme: ThemeVars, dark: boolean): string {
  const washes = themeSurfaces(theme, dark).map((surface) =>
    flattenThemeColor(themeColorWithAlpha(accent, MONOGRAM_TINT_ALPHA), surface),
  );
  return themeAccentWithContrast(accent, washes, MIN_INK_CONTRAST);
}

/**
 * A label on a fill at >= MIN_INK_CONTRAST. The label moves first; when it is already pure
 * black/white and still short (white on a mid-saturation brand blue), the fill moves instead.
 */
function inkPair(foreground: string, background: string): SolidButtonColors {
  const ink = themeColorWithContrast(foreground, background, MIN_INK_CONTRAST);
  if (themeColorContrastRatio(ink, background) >= MIN_INK_CONTRAST) {
    return { background, foreground: ink };
  }
  return {
    background: themeColorWithContrast(background, ink, MIN_INK_CONTRAST),
    foreground: ink,
  };
}

export interface SolidButtonColors {
  readonly background: string;
  readonly foreground: string;
}

/**
 * Solid call-to-action colours. Disabled is its own opaque pair rather than a 0.42 opacity fade,
 * because a faded label measured 2.78:1 and the fade also lets the card show through.
 */
export function solidButtonColors(
  theme: ThemeVars,
  dark: boolean,
  enabled: boolean,
): SolidButtonColors {
  const [screen = dark ? BLACK : WHITE, , card = screen] = themeSurfaces(theme, dark);
  if (enabled) {
    const background = flattenThemeColor(pick(theme, "--color-primary", card), card);
    return inkPair(pick(theme, "--color-primary-foreground", screen), background);
  }
  const background = flattenThemeColor(pick(theme, "--color-subtle-strong", card), card);
  return {
    background,
    foreground: themeColorWithContrast(
      pick(theme, "--color-foreground-muted", pick(theme, "--color-foreground", "oklch(0.6 0 0)")),
      background,
      MIN_INK_CONTRAST,
    ),
  };
}

export interface ThemeInk {
  readonly screen: string;
  readonly card: string;
  readonly foreground: string;
  readonly mutedForeground: string;
  readonly badge: string;
  readonly badgeForeground: string;
}

/** Screen + card + text/badge ink for plain empty/error states, every pair >= 5.0:1. */
export function themeInkForeground(theme: ThemeVars, dark: boolean): ThemeInk {
  const [screen = dark ? BLACK : WHITE, , card = screen] = themeSurfaces(theme, dark);
  const foreground = themeColorWithContrast(
    pick(theme, "--color-foreground", dark ? WHITE : BLACK),
    [screen, card],
    MIN_INK_CONTRAST,
  );
  const badge = flattenThemeColor(
    themeColorWithAlpha(pick(theme, "--color-primary", foreground), 0.18),
    card,
  );
  return {
    screen,
    card,
    foreground,
    mutedForeground: themeColorWithContrast(
      pick(theme, "--color-foreground-muted", foreground),
      [screen, card],
      MIN_INK_CONTRAST,
    ),
    badge,
    badgeForeground: themeAccentWithContrast(
      pick(theme, "--color-primary", foreground),
      [badge],
      MIN_INK_CONTRAST,
    ),
  };
}

export interface NativeSheetColors {
  readonly background: string;
  readonly foreground: string;
  readonly primary: string;
  readonly primaryForeground: string;
  readonly mutedForeground: string;
  readonly input: string;
  readonly border: string;
}

/** What a native sheet host (Clerk) needs to match the active theme and stay legible. */
export function nativeSheetColors(theme: ThemeVars, dark: boolean): NativeSheetColors {
  const screen = flattenThemeColor(
    pick(theme, "--color-sheet-solid", pick(theme, "--color-screen", dark ? BLACK : WHITE)),
    dark ? BLACK : WHITE,
  );
  const foreground = themeColorWithContrast(
    pick(theme, "--color-foreground", dark ? WHITE : BLACK),
    screen,
    MIN_INK_CONTRAST,
  );
  const action = inkPair(
    pick(theme, "--color-primary-foreground", screen),
    flattenThemeColor(pick(theme, "--color-primary", foreground), screen),
  );
  return {
    background: screen,
    foreground,
    primary: action.background,
    primaryForeground: action.foreground,
    mutedForeground: themeColorWithContrast(
      pick(theme, "--color-foreground-muted", foreground),
      screen,
      MIN_INK_CONTRAST,
    ),
    input: flattenThemeColor(pick(theme, "--color-input", screen), screen),
    border: flattenThemeColor(pick(theme, "--color-border", foreground), screen),
  };
}
