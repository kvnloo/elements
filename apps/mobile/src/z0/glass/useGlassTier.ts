import { nextTier, type GlassTier } from "@t3tools/z0-gestures/thermal-glass";
import { useEffect, useRef, useState } from "react";

import { readThermalHeadroom } from "./native-window-glass";

const POLL_MS = 2000;

/** Blur multiplier per tier: Prism full, Frost half, Smoke none (flat tinted scrim). */
export const TIER_BLUR_SCALE: Readonly<Record<GlassTier, number>> = {
  prism: 1,
  frost: 0.5,
  smoke: 0,
};

/**
 * Thermal step-down for glass. Headroom comes from `PowerManager.getThermalHeadroom`; frame p99
 * has no sampler yet, so it is 0 and only thermals drive the tier.
 */
export function useGlassTier(enabled: boolean): GlassTier {
  const [tier, setTier] = useState<GlassTier>("prism");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls native PowerManager thermal headroom on a timer
  useEffect(() => {
    if (!enabled) return undefined;
    let calm = 0;
    let current: GlassTier = "prism";
    const id = setInterval(() => {
      const next = nextTier(current, { headroom: readThermalHeadroom(), frameP99Ms: 0 }, calm);
      calm = next.calm;
      if (next.tier !== current) {
        current = next.tier;
        setTier(next.tier);
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [enabled]);
  return enabled ? tier : "prism";
}

/** A tier change eases the backdrop blur over this long instead of snapping in one frame. */
export const TIER_RAMP_MS = 600;
export const TIER_RAMP_STEPS = 8;

/** Blur scale `step` of `steps` along a smoothstep from `from` to `to`. */
export function rampedTierScale(from: number, to: number, step: number, steps: number): number {
  const t = Math.min(1, Math.max(0, steps > 0 ? step / steps : 1));
  return from + (to - from) * t * t * (3 - 2 * t);
}

/**
 * The blur multiplier for `tier`, ramped across a few frames when the tier changes. An
 * interrupted ramp restarts from wherever it got to, so a flapping tier never jumps.
 * Reduced motion snaps, as every other z0 motion does.
 */
export function useTierBlurScale(tier: GlassTier, reduceMotion: boolean): number {
  const target = TIER_BLUR_SCALE[tier];
  const [scale, setScale] = useState(target);
  const currentRef = useRef(target);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps a timed blur ramp toward the new tier's scale
  useEffect(() => {
    const from = currentRef.current;
    if (reduceMotion) {
      currentRef.current = target;
      return undefined;
    }
    // Runs even when `from === target` so a scale left stale by a reduced-motion snap catches up.
    let step = 0;
    const id = setInterval(() => {
      step += 1;
      const next = rampedTierScale(from, target, step, TIER_RAMP_STEPS);
      currentRef.current = next;
      setScale(next);
      if (step >= TIER_RAMP_STEPS) clearInterval(id);
    }, TIER_RAMP_MS / TIER_RAMP_STEPS);
    return () => clearInterval(id);
  }, [target, reduceMotion]);
  return reduceMotion ? target : scale;
}
