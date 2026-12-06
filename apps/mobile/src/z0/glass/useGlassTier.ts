import { nextTier, type GlassTier } from "@t3tools/z0-gestures/thermal-glass";
import { useEffect, useState } from "react";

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
