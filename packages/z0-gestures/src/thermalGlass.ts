/**
 * Thermal step-down for glass (J4): Prism -> Frost -> Smoke/Etched. Driven by
 * `PowerManager.getThermalHeadroom()` (forecast; 1.0 = throttling threshold) and frame p99.
 * 120Hz is voted only while moving. Step-down is immediate, step-up needs hysteresis so the
 * material never flaps.
 */
export type GlassTier = "prism" | "frost" | "smoke";

export interface ThermalSample {
  /** getThermalHeadroom(10); NaN when unsupported. */
  readonly headroom: number;
  readonly frameP99Ms: number;
}

export const FRAME_BUDGET_MS = 8.3;
export const FRAME_HARD_MS = 16.7;

const RANK: Readonly<Record<GlassTier, number>> = { prism: 0, frost: 1, smoke: 2 };
const BY_RANK: ReadonlyArray<GlassTier> = ["prism", "frost", "smoke"];

function demand(sample: ThermalSample): GlassTier {
  const h = Number.isFinite(sample.headroom) ? sample.headroom : 0;
  if (h >= 0.95 || sample.frameP99Ms > FRAME_HARD_MS) return "smoke";
  if (h >= 0.75 || sample.frameP99Ms > FRAME_BUDGET_MS) return "frost";
  return "prism";
}

/** Step down at once; step up one tier only after `calmSamples` consecutive calmer samples. */
export function nextTier(
  current: GlassTier,
  sample: ThermalSample,
  calm: number,
  calmSamples = 5,
): { readonly tier: GlassTier; readonly calm: number } {
  const wanted = demand(sample);
  if (RANK[wanted] > RANK[current]) return { tier: wanted, calm: 0 };
  if (RANK[wanted] < RANK[current]) {
    const calmNow = calm + 1;
    return calmNow >= calmSamples
      ? { tier: BY_RANK[RANK[current] - 1]!, calm: 0 }
      : { tier: current, calm: calmNow };
  }
  return { tier: current, calm: 0 };
}

export const wantsHighRefresh = (moving: boolean, tier: GlassTier): boolean =>
  moving && tier !== "smoke";
