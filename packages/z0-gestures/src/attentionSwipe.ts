/**
 * Attention-card vocabulary: swipe right approves (behind a biometric gate), swipe up casts the
 * card to the big screen. One axis wins per drag; each arm has hysteresis so a wobbling thumb
 * never flaps haptics, and a fast fling commits short of the arm distance.
 */
export type AttentionArm = "none" | "approve" | "cast";

export interface AttentionGeometry {
  readonly approveArm: number;
  readonly approveDisarm: number;
  readonly castArm: number;
  readonly castDisarm: number;
  /** Cross-axis travel above this share of the main axis cancels the arm (diagonal = unsure). */
  readonly axisRatio: number;
  readonly flingVelocity: number;
  /** A fling still needs this much travel so a tap-jitter never commits. */
  readonly flingMinTravel: number;
  readonly edgeGuard: number;
}

function attentionGeometry(override?: AttentionGeometry): AttentionGeometry {
  "worklet";
  return (
    override ?? {
      approveArm: 120,
      approveDisarm: 96,
      castArm: 96,
      castDisarm: 72,
      axisRatio: 0.6,
      flingVelocity: 900,
      flingMinTravel: 48,
      edgeGuard: 36,
    }
  );
}

export const DEFAULT_ATTENTION_GEOMETRY: AttentionGeometry = attentionGeometry();

/** Arm after the finger moves to (dx, dy); dy is negative upward. */
export function nextAttentionArm(
  previous: AttentionArm,
  dx: number,
  dy: number,
  canApprove: boolean,
  canCast: boolean,
  geometryOverride?: AttentionGeometry,
): AttentionArm {
  "worklet";
  const g = attentionGeometry(geometryOverride);
  const right = Math.max(0, dx);
  const up = Math.max(0, -dy);
  if (canApprove && right > up && Math.abs(dy) <= right * g.axisRatio) {
    if (right >= g.approveArm) return "approve";
    if (previous === "approve" && right >= g.approveDisarm) return "approve";
  }
  if (canCast && up > right && Math.abs(dx) <= up * g.axisRatio) {
    if (up >= g.castArm) return "cast";
    if (previous === "cast" && up >= g.castDisarm) return "cast";
  }
  return "none";
}

/** What release commits: the armed action, or a fast fling along a permitted axis. */
export function commitAttention(
  armed: AttentionArm,
  dx: number,
  dy: number,
  vx: number,
  vy: number,
  canApprove: boolean,
  canCast: boolean,
  geometryOverride?: AttentionGeometry,
): AttentionArm {
  "worklet";
  if (armed !== "none") return armed;
  const g = attentionGeometry(geometryOverride);
  if (
    canApprove &&
    vx >= g.flingVelocity &&
    dx >= g.flingMinTravel &&
    Math.abs(dy) <= dx * g.axisRatio
  )
    return "approve";
  if (
    canCast &&
    -vy >= g.flingVelocity &&
    -dy >= g.flingMinTravel &&
    Math.abs(dx) <= -dy * g.axisRatio
  )
    return "cast";
  return "none";
}

/** Touches inside the system back-gesture edge stay with the OS. */
export function attentionClaims(x: number, geometryOverride?: AttentionGeometry): boolean {
  "worklet";
  return x >= attentionGeometry(geometryOverride).edgeGuard;
}

/** 0..1 progress toward the arm on each axis, for underlay feedback. */
export function attentionProgress(
  dx: number,
  dy: number,
  geometryOverride?: AttentionGeometry,
): { readonly approve: number; readonly cast: number } {
  "worklet";
  const g = attentionGeometry(geometryOverride);
  return {
    approve: Math.min(1, Math.max(0, dx) / g.approveArm),
    cast: Math.min(1, Math.max(0, -dy) / g.castArm),
  };
}
