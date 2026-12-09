/** Pure fan layout for the Spark Burst. Offsets are from the spark's centre, in dp. */
export interface BurstSlot {
  readonly dx: number;
  readonly dy: number;
  readonly rotateDeg: number;
  readonly delayMs: number;
  readonly scale: number;
}

export interface BurstLayoutInput {
  readonly count: number;
  readonly width: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
}

/** Fixed per-slot tilt so the collage feels hand-tossed but is identical on every open. */
const TILTS = [-9, 7, -4, 11, -12, 5, -7, 9] as const;
/** Alternating drift so cards fan above the spark instead of stacking in a column. */
const ROWS = [
  [0.0, 0.85],
  [-0.62, 0.5],
  [0.62, 0.5],
  [-0.46, 1.3],
  [0.46, 1.3],
  [-0.8, 1.05],
  [0.8, 1.05],
  [0.0, 1.75],
] as const;

export function burstLayout({
  count,
  width,
  cardWidth,
  cardHeight,
}: BurstLayoutInput): ReadonlyArray<BurstSlot> {
  const n = Math.max(0, Math.min(8, Math.trunc(count)));
  const reach = Math.max(0, (width - cardWidth) / 2 - 4);
  const slots: BurstSlot[] = [];
  for (let i = 0; i < n; i += 1) {
    const [fx, fy] = ROWS[i]!;
    slots.push({
      dx: Math.round(fx * reach),
      dy: -Math.round(fy * cardHeight * 0.92),
      rotateDeg: TILTS[i]!,
      delayMs: i * 34,
      scale: i === 0 ? 1.08 : 1 - (i % 3) * 0.04,
    });
  }
  return slots;
}
