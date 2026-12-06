/**
 * `phantomat` spatial zoom: one continuous axis `Dock (0) <-> Thread (1) <-> Ripple Canvas (2)`.
 *
 * Domain model: the zoom position `z` is a single number. Pinch and flick move it, release settles
 * it onto a level, and the shared-element `anchor` rect and the Prism edge-lens strength are both
 * pure functions of `z` and velocity, so a card keeps its identity across every level.
 */

export const ZOOM_LEVELS = ["dock", "thread", "canvas"] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];
export const MAX_Z = ZOOM_LEVELS.length - 1;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// The pure helpers below run inside Reanimated worklets (useAnimatedStyle, gesture callbacks).
// A plain function captured there is a remote function and throws on the UI runtime, which
// tears down React and leaves Home blank, so each one is marked "worklet".
function clampZ(z: number): number {
  "worklet";
  return Number.isFinite(z) ? Math.max(0, Math.min(MAX_Z, z)) : 0;
}

/** Pinch-out zooms toward the canvas. `scale` is the incremental gesture scale (1 = no change). */
export function applyPinch(z: number, scale: number): number {
  "worklet";
  if (!(scale > 0) || !Number.isFinite(scale)) return clampZ(z);
  return clampZ(z + Math.log2(scale) * 1.2);
}

/** A vertical drag of `dyPx` (negative = up = deeper) over `travelPx` of travel covers one level. */
export function applyFlickDrag(z: number, dyPx: number, travelPx = 320): number {
  "worklet";
  return clampZ(z - dyPx / Math.max(1, travelPx));
}

/**
 * Settle on release. A flick above `flickPxPerSec` moves one level in its direction
 * (up = deeper); otherwise snap to the nearest level. Never skips more than one level per release.
 */
export function settleLevel(z: number, velocityPxPerSec = 0, flickPxPerSec = 600): ZoomLevel {
  const here = clampZ(z);
  let target = Math.round(here);
  if (Math.abs(velocityPxPerSec) >= flickPxPerSec) {
    target = velocityPxPerSec < 0 ? Math.floor(here) + 1 : Math.ceil(here) - 1;
  }
  const from = Math.round(here);
  const bounded = Math.max(0, Math.min(MAX_Z, target));
  return ZOOM_LEVELS[Math.max(from - 1, Math.min(from + 1, bounded))]!;
}

/** Piecewise-linear rect of one anchored object between the levels it is laid out at. */
export function interpolateAnchor(rects: Readonly<Record<ZoomLevel, Rect>>, z: number): Rect {
  const here = clampZ(z);
  const lo = Math.min(MAX_Z - 1, Math.floor(here));
  const t = here - lo;
  const a = rects[ZOOM_LEVELS[lo]!];
  const b = rects[ZOOM_LEVELS[lo + 1]!];
  const mix = (p: number, q: number): number => p + (q - p) * t;
  return {
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    width: mix(a.width, b.width),
    height: mix(a.height, b.height),
  };
}

export interface LensParams {
  /** At or below this |velocity| the lens is exactly 0 (no distortion at rest). */
  readonly deadzonePxPerSec: number;
  readonly fullPxPerSec: number;
  readonly maxStrength: number;
}
export const DEFAULT_LENS: LensParams = {
  deadzonePxPerSec: 40,
  fullPxPerSec: 2400,
  maxStrength: 1,
};

/** Prism edge lens strength in [0, maxStrength], smoothstep-gated by zoom velocity. */
export function lensStrength(velocityPxPerSec: number, params: LensParams = DEFAULT_LENS): number {
  "worklet";
  const v = Math.abs(velocityPxPerSec);
  if (!Number.isFinite(v) || v <= params.deadzonePxPerSec) return 0;
  const t = Math.min(
    1,
    (v - params.deadzonePxPerSec) / (params.fullPxPerSec - params.deadzonePxPerSec),
  );
  return params.maxStrength * t * t * (3 - 2 * t);
}
