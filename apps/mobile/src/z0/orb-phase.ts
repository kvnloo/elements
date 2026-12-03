export type OrbPhase = "idle" | "connecting" | "listening" | "thinking" | "speaking";
export type OrbState = { phase: OrbPhase };
export type OrbSize = number | "hero";

export const HERO_ORB_SIZE = 220;

export function orbPixels(size: OrbSize): number {
  return size === "hero" ? HERO_ORB_SIZE : size;
}

/** Denser silhouette as the orb grows; tiny badges keep a cheap 32. */
export function orbDotCount(size: OrbSize): number {
  const px = orbPixels(size);
  return px <= 20 ? 32 : px >= 160 ? 160 : 96;
}

/**
 * Per-phase motion, all driven by one shared 0..1 clock (see OrbMotion).
 * scale(p) = base + amp * wave(p): "cos" breathes around base, "abs" pulses outward from base.
 * radiusX/radiusY are the dot sphere's radii in the 64-unit viewBox (26 = full).
 */
export type OrbMotionParams = {
  animated: boolean;
  spin: number;
  base: number;
  amp: number;
  beats: number;
  wave: "cos" | "abs";
  radiusX: number;
  radiusY: number;
  opacity: number;
};

const STILL = {
  spin: 0,
  base: 1,
  amp: 0,
  beats: 0,
  wave: "cos",
  radiusX: 26,
  radiusY: 26,
} as const;

export function orbMotion(phase: OrbPhase): OrbMotionParams {
  switch (phase) {
    case "idle":
      return { ...STILL, animated: false, opacity: 0.55 };
    case "thinking":
      return {
        animated: true,
        spin: 360,
        base: 0.96,
        amp: 0.04,
        beats: 2,
        wave: "cos",
        radiusX: 26,
        radiusY: 26,
        opacity: 1,
      };
    case "listening":
      return {
        animated: true,
        spin: 90,
        base: 0.93,
        amp: 0.03,
        beats: 1,
        wave: "cos",
        radiusX: 23,
        radiusY: 23,
        opacity: 1,
      };
    case "speaking":
      return {
        animated: true,
        spin: 540,
        base: 1,
        amp: 0.07,
        beats: 8,
        wave: "abs",
        radiusX: 26,
        radiusY: 26,
        opacity: 1,
      };
    case "connecting":
      return {
        animated: true,
        spin: 180,
        base: 0.9,
        amp: 0.05,
        beats: 1,
        wave: "cos",
        radiusX: 24,
        radiusY: 24,
        opacity: 0.75,
      };
  }
}

/** Pure sample of the orb's transform at clock position p; the worklet mirrors this arithmetic. */
export function orbFrame(m: OrbMotionParams, p: number): { rotate: number; scale: number } {
  const wave =
    m.wave === "abs"
      ? Math.abs(Math.sin(p * Math.PI * m.beats))
      : Math.cos(p * Math.PI * 2 * m.beats);
  return { rotate: p * m.spin, scale: m.base + m.amp * wave };
}
