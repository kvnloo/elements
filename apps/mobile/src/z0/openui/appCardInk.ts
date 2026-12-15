import type { AppCardTheme } from "@t3tools/z0-openui/app-card-themes";

/**
 * Smallest touch target (dp) for any interactive OpenUI app-card control (WCAG 2.5.8 / Material).
 * 45, not 44: at 420 dpi (2.625x) 44dp = 115.5px floors to 115px = 43.81dp, which fails a literal
 * `>= 44.0dp` bounds check; 45dp = 118.1px floors to 118px = 44.95dp >= 44.0dp.
 */
export const MIN_TOUCH = 45;

/** Text headroom shared with the feed-card tones; WCAG AA itself is 4.5:1. */
export const MIN_CONTRAST = 5;

type Rgb = readonly [number, number, number];
const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

function toRgb(value: string, under: Rgb = BLACK): Rgb {
  const h = value.replace("#", "");
  const channels = [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  const alpha = h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1;
  return channels.map((c, i) => c * alpha + under[i]! * (1 - alpha)) as unknown as Rgb;
}

function toHex(color: Rgb): string {
  return `#${color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const worst = (ink: Rgb, backgrounds: readonly Rgb[]) =>
  Math.min(...backgrounds.map((bg) => ratio(ink, bg)));

function mix(from: Rgb, to: Rgb, t: number): Rgb {
  return from.map((c, i) => c + (to[i]! - c) * t) as unknown as Rgb;
}

/** Black or white, whichever reads better on an opaque `#rrggbb` fill. */
export function readableInk(fill: string): string {
  const bg = toRgb(fill);
  return ratio(WHITE, bg) >= ratio(BLACK, bg) ? toHex(WHITE) : toHex(BLACK);
}

/** Moves `color` toward `target` in 2% steps until `ok` holds; null when it never does. */
function shift(color: Rgb, target: Rgb, ok: (candidate: Rgb) => boolean): Rgb | null {
  for (let step = 0; step <= 50; step += 1) {
    const candidate = mix(color, target, step / 50);
    if (ok(candidate)) return candidate;
  }
  return null;
}

/** Text colour that keeps its hue but reads >= MIN_CONTRAST on every background it is drawn on. */
function legibleText(color: string, backgrounds: readonly Rgb[]): string {
  const ink = toRgb(color);
  if (worst(ink, backgrounds) >= MIN_CONTRAST) return color;
  const toward = [BLACK, WHITE]
    .map((target) => shift(ink, target, (c) => worst(c, backgrounds) >= MIN_CONTRAST))
    .filter((c): c is Rgb => c !== null)
    .sort((a, b) => ratio(a, ink) - ratio(b, ink))[0];
  return toHex(toward ?? (worst(BLACK, backgrounds) >= worst(WHITE, backgrounds) ? BLACK : WHITE));
}

/** A status tone used as text on the card and as a badge fill under black/white ink. */
function legibleTone(color: string, backgrounds: readonly Rgb[]): string {
  const both = (c: Rgb) =>
    worst(c, backgrounds) >= MIN_CONTRAST && ratio(c, toRgb(readableInk(toHex(c)))) >= MIN_CONTRAST;
  const tone = toRgb(color);
  if (both(tone)) return color;
  const toward = [BLACK, WHITE]
    .map((target) => shift(tone, target, both))
    .filter((c): c is Rgb => c !== null)
    .sort((a, b) => ratio(a, tone) - ratio(b, tone))[0];
  return toward ? toHex(toward) : color;
}

/** Button fill and label: keep the brand pair if it holds, else the smallest fill shift that does. */
function legibleButton(fill: string, label: string): { fill: string; label: string } {
  const base = toRgb(fill);
  if (ratio(toRgb(label), base) >= MIN_CONTRAST) return { fill, label };
  let best: { fill: string; label: string; distance: number } | null = null;
  for (const [ink, target] of [
    [toRgb(label), luminance(toRgb(label)) > 0.5 ? BLACK : WHITE],
    [WHITE, BLACK],
    [BLACK, WHITE],
  ] as const) {
    const moved = shift(base, target, (c) => ratio(ink, c) >= MIN_CONTRAST);
    if (!moved) continue;
    const distance = Math.abs(luminance(moved) - luminance(base));
    if (!best || distance < best.distance)
      best = { fill: toHex(moved), label: toHex(ink), distance };
  }
  return best ? { fill: best.fill, label: best.label } : { fill, label: readableInk(fill) };
}

/** A brand or identity swatch with an ink that holds MIN_CONTRAST; the swatch moves only if it must. */
export function legibleBadge(fill: string): { fill: string; ink: string } {
  const { fill: moved, label } = legibleButton(fill, readableInk(fill));
  return { fill: moved, ink: label };
}

const cache = new WeakMap<AppCardTheme, AppCardTheme>();

/**
 * The app's design-system tokens, nudged only where a text/badge pair falls under MIN_CONTRAST.
 * Primer dark's white-on-green "Open" badge measured 2.47:1; the shared tokens stay brand-true
 * and the cards read them through here.
 */
export function legibleCardTheme(theme: AppCardTheme): AppCardTheme {
  const cached = cache.get(theme);
  if (cached) return cached;
  const surface = toRgb(theme.surface);
  const alt = toRgb(theme.surfaceAlt, surface);
  const container = toRgb(theme.container, surface);
  const onSurfaces = [surface, alt];
  const tones = [surface, alt];
  const primary = legibleButton(theme.primary, theme.onPrimary);
  const next: AppCardTheme = {
    ...theme,
    primary: primary.fill,
    onPrimary: primary.label,
    onSurface: legibleText(theme.onSurface, onSurfaces),
    onContainer: legibleText(theme.onContainer, [container]),
    muted: legibleText(theme.muted, [surface, alt, container]),
    success: legibleTone(theme.success, tones),
    warning: legibleTone(theme.warning, tones),
    danger: legibleTone(theme.danger, tones),
    done: legibleTone(theme.done, tones),
  };
  cache.set(theme, next);
  return next;
}
