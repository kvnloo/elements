export const MIN_RADIAL_ACTIONS = 3;
export const MAX_RADIAL_ACTIONS = 8;

export interface RadialPoint {
  readonly x: number;
  readonly y: number;
}

/** Reanimated worklet check synchronizing UI wheel and action menu sector count. */
export function isRadialActionCountValid(count: number): boolean {
  "worklet";
  return count >= MIN_RADIAL_ACTIONS && count <= MAX_RADIAL_ACTIONS;
}

/** Clamps the bloomed wheel center away from viewport edges and safe insets. */
export function clampRadialCenter(
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 128,
  edgePadding = 16,
  bottomInset = 24,
): RadialPoint {
  "worklet";
  const insetX = radius + edgePadding;
  const maxX = Math.max(insetX, width - insetX);
  const minY = insetX;
  const maxY = Math.max(minY, height - radius - bottomInset);
  return {
    x: Math.max(insetX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

/** Wraps an angle difference onto [-PI, PI] for sector boundary hysteresis. */
function wrappedAngleDelta(a: number, b: number): number {
  "worklet";
  const twoPi = Math.PI * 2;
  let delta = (a - b) % twoPi;
  if (delta > Math.PI) delta -= twoPi;
  if (delta < -Math.PI) delta += twoPi;
  return delta;
}

/**
 * Resolves the active radial sector under the thumb for a Swype press-slide-release stroke.
 * Adds angular hysteresis around `previousSector` so gliding along a boundary never flickers.
 */
export function resolveRadialSector(input: {
  readonly dx: number;
  readonly dy: number;
  readonly count: number;
  readonly isLeft: boolean;
  readonly previousSector?: number;
  readonly deadZonePx?: number;
  readonly hysteresisRad?: number;
}): number {
  "worklet";
  const count = input.count;
  if (!isRadialActionCountValid(count)) return -1;
  const deadZone = input.deadZonePx ?? 28;
  const distance = Math.hypot(input.dx, input.dy);
  if (distance < deadZone) return -1;

  const orientedX = input.isLeft ? -input.dx : input.dx;
  const rawAngle = Math.atan2(input.dy, orientedX) + Math.PI / 2;
  const twoPi = Math.PI * 2;
  const step = twoPi / count;
  const normalized = ((rawAngle % twoPi) + twoPi) % twoPi;
  const candidate = Math.round(normalized / step) % count;

  const prev = input.previousSector ?? -1;
  if (prev >= 0 && prev < count && prev !== candidate) {
    const prevCenter = prev * step;
    const distFromPrev = Math.abs(wrappedAngleDelta(normalized, prevCenter));
    const margin = input.hysteresisRad ?? 0.14;
    if (distFromPrev < step / 2 + margin) {
      return prev;
    }
  }

  return candidate;
}

/** Returns offset from wheel center for sector `index` (mirrored for left-handed layout). */
export function radialSectorPosition(
  index: number,
  count: number,
  isLeft: boolean,
  radius = 84,
): RadialPoint {
  "worklet";
  if (count <= 0) return { x: 0, y: 0 };
  const angle = (index * Math.PI * 2) / count - Math.PI / 2;
  return {
    x: Math.cos(angle) * radius * (isLeft ? -1 : 1),
    y: Math.sin(angle) * radius,
  };
}
