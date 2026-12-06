import { contrast } from "./themeContrastAudit";

/**
 * Adaptive scrim behind text. The wallpaper is unknown, so the scrim solves for the worst
 * pixel under the text, not the average. Floating chrome (nav pill) must hide what scrolls
 * under it: row text seen through the pill stays <= NAV_GHOST_MAX against the pill (D5).
 */
export type Rgb = readonly [number, number, number];

export const BODY_CONTRAST_MIN = 4.5;
export const NAV_GHOST_MAX = 1.25;
export const SCRIM_MAX_ALPHA = 0.92;

export const blend = (top: Rgb, bottom: Rgb, a: number): Rgb => [
  top[0] * a + bottom[0] * (1 - a),
  top[1] * a + bottom[1] * (1 - a),
  top[2] * a + bottom[2] * (1 - a),
];

/** Smallest scrim alpha (0.02 steps) at which `text` reaches `target` over `wallpaper`. */
export function solveScrimAlpha(
  wallpaper: Rgb,
  scrim: Rgb,
  text: Rgb,
  target: number = BODY_CONTRAST_MIN,
): number {
  for (let a = 0; a <= SCRIM_MAX_ALPHA + 1e-9; a += 0.02) {
    if (contrast(text, blend(scrim, wallpaper, a)) >= target) return Math.round(a * 100) / 100;
  }
  return SCRIM_MAX_ALPHA;
}

/** Smallest pill-backing alpha at which row text under the pill reads <= NAV_GHOST_MAX. */
export function solveNavPillAlpha(wallpaper: Rgb, pill: Rgb, rowText: Rgb): number {
  for (let a = 0; a <= 1 + 1e-9; a += 0.02) {
    const surface = blend(pill, wallpaper, a);
    const seen = blend(pill, rowText, a);
    if (contrast(seen, surface) <= NAV_GHOST_MAX) return Math.round(a * 100) / 100;
  }
  return 1;
}

export const WALLPAPER_EXTREMES: ReadonlyArray<Rgb> = [
  [0, 0, 0],
  [255, 255, 255],
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [0, 255, 255],
  [255, 0, 255],
  [128, 128, 128],
  [64, 64, 64],
  [192, 192, 192],
  [255, 200, 0],
  [0, 90, 60],
  [250, 245, 235],
  [10, 12, 12],
  [240, 240, 255],
  [200, 30, 30],
  [30, 30, 200],
  [120, 255, 120],
  [255, 120, 255],
];
