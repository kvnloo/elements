export interface VelocityScrubInput {
  readonly startIndex: number;
  readonly deltaPx: number;
  readonly count: number;
  readonly velocityPxPerSec?: number;
  readonly previousIndex?: number;
  readonly basePxPerStep?: number;
}

export interface VelocityScrubResult {
  readonly index: number;
  readonly crossedDetent: boolean;
  readonly normalizedProgress: number;
}

/** Fast flicks compress step distance so Swype slides cover lists quickly; slow glides keep single-item precision. */
export function pxPerStep(velocityPxPerSec = 0, basePx = 40): number {
  "worklet";
  const speedRatio = Math.min(1, Math.abs(velocityPxPerSec) / 1200);
  return basePx / (1 + 0.5 * speedRatio);
}

/** Resolves index along a horizontal/vertical hold-and-slide strip with single-crossing detent flagging. */
export function resolveVelocityScrub(input: VelocityScrubInput): VelocityScrubResult {
  "worklet";
  if (input.count <= 0) {
    return { index: -1, crossedDetent: false, normalizedProgress: 0 };
  }
  const maxIndex = input.count - 1;
  const clampedStart = Math.max(0, Math.min(maxIndex, Math.round(input.startIndex)));
  const stepPx = Math.max(8, pxPerStep(input.velocityPxPerSec ?? 0, input.basePxPerStep ?? 40));
  const rawIndex = clampedStart + Math.round(input.deltaPx / stepPx);
  const index = Math.max(0, Math.min(maxIndex, rawIndex));
  const prev = input.previousIndex;
  const crossedDetent = prev !== undefined && prev >= 0 && prev <= maxIndex && prev !== index;
  const normalizedProgress = maxIndex === 0 ? 1 : index / maxIndex;
  return { index, crossedDetent, normalizedProgress };
}
