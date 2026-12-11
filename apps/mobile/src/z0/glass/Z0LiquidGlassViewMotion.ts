/**
 * Pure idle-free motion gate; TS twin of `Z0MotionGate.kt`, keep them equivalent.
 * Nothing runs at rest; tilt past the deadband or a pulse runs the loop for SETTLE_MS, then stops.
 */

export const MOTION_DEADBAND = 0.012;
export const MOTION_SETTLE_MS = 300;

export interface MotionEligibilityInput {
  readonly attached: boolean;
  readonly windowVisible: boolean;
  readonly preset: string;
  readonly material: string;
  readonly kind: string;
  readonly reduceMotion: boolean;
  readonly thermalThrottled: boolean;
}

function isLive(input: MotionEligibilityInput): boolean {
  return (
    input.attached && input.windowVisible && input.preset !== "off" && input.kind !== "preview"
  );
}

/** The view may animate at all (frame loop is allowed to wake). */
export function canAnimate(input: MotionEligibilityInput): boolean {
  return (
    isLive(input) &&
    !input.reduceMotion &&
    !input.thermalThrottled &&
    (input.material === "water" || input.preset === "prism" || input.material === "quartz")
  );
}

/** The tilt sensor should be registered (it is cheap; it never drives vsync by itself). */
export function wantsSensor(input: MotionEligibilityInput): boolean {
  return (
    isLive(input) &&
    !input.reduceMotion &&
    (input.material === "quartz" || input.preset === "prism")
  );
}

export class MotionGate {
  private lastMotionMs = Number.NEGATIVE_INFINITY;
  private baseRx = Number.NaN;
  private baseRy = Number.NaN;

  /** Prop transition / explicit interaction: wake for one settle window. */
  pulse(nowMs: number): void {
    this.lastMotionMs = nowMs;
  }

  /**
   * Feed a sensor sample. Returns true only when it differs from the last ACCEPTED sample by more
   * than the deadband (the caller then invalidates and wakes the loop). The first sample only
   * establishes the baseline.
   */
  onSensorSample(rx: number, ry: number, nowMs: number): boolean {
    if (Number.isNaN(this.baseRx)) {
      this.baseRx = rx;
      this.baseRy = ry;
      return false;
    }
    if (
      Math.abs(rx - this.baseRx) <= MOTION_DEADBAND &&
      Math.abs(ry - this.baseRy) <= MOTION_DEADBAND
    ) {
      return false;
    }
    this.baseRx = rx;
    this.baseRy = ry;
    this.lastMotionMs = nowMs;
    return true;
  }

  /** True while the frame loop should keep running. Callers stop (not re-post) on false. */
  isMoving(nowMs: number): boolean {
    return nowMs - this.lastMotionMs < MOTION_SETTLE_MS;
  }

  /** Forget everything (detach / hidden / reduceMotion): next wake starts from a clean baseline. */
  reset(): void {
    this.lastMotionMs = Number.NEGATIVE_INFINITY;
    this.baseRx = Number.NaN;
    this.baseRy = Number.NaN;
  }
}

/**
 * Whether the Choreographer loop must be running right now. This is the single decision used by
 * both start (on wake) and doFrame (stop when settled).
 */
export function shouldRunFrameLoop(
  input: MotionEligibilityInput,
  gate: MotionGate,
  nowMs: number,
): boolean {
  return canAnimate(input) && gate.isMoving(nowMs);
}
