export type MicChordIntent =
  | "idle"
  | "primary_tap"
  | "bloom_radial"
  | "slide_up_lock"
  | "slide_inward_quick"
  | "slide_cancel";

export interface MicChordInput {
  readonly dx: number;
  readonly dy: number;
  readonly elapsedMs: number;
  readonly isLeft: boolean;
  readonly released: boolean;
  readonly holdMs?: number;
  readonly slideThresholdPx?: number;
}

export interface MicChordResolution {
  readonly intent: MicChordIntent;
  readonly progress: number;
}

/**
 * Classifies one continuous thumb contact on the bottom hub:
 *   - Quick tap (< 220ms, tiny move) -> primary_tap
 *   - Hold in place (>= 280ms) -> bloom_radial (opens Swype wheel)
 *   - Slide UP -> slide_up_lock (hands-free call / continuous voice)
 *   - Slide INWARD (left on right-hand phone, right on left-hand phone) -> slide_inward_quick
 *   - Slide DOWN -> slide_cancel
 */
export function resolveMicChord(input: MicChordInput): MicChordResolution {
  "worklet";
  const holdMs = input.holdMs ?? 280;
  const threshold = input.slideThresholdPx ?? 48;
  const distance = Math.hypot(input.dx, input.dy);

  if (input.dy >= threshold * 0.85 && Math.abs(input.dy) >= Math.abs(input.dx)) {
    return {
      intent: "slide_cancel",
      progress: Math.min(1, input.dy / threshold),
    };
  }

  if (-input.dy >= threshold && Math.abs(input.dy) >= Math.abs(input.dx)) {
    return {
      intent: "slide_up_lock",
      progress: Math.min(1, -input.dy / (threshold * 1.5)),
    };
  }

  const inwardDx = input.isLeft ? input.dx : -input.dx;
  if (inwardDx >= threshold && Math.abs(input.dx) > Math.abs(input.dy)) {
    return {
      intent: "slide_inward_quick",
      progress: Math.min(1, inwardDx / (threshold * 1.5)),
    };
  }

  if (input.released && distance < 16 && input.elapsedMs < holdMs) {
    return { intent: "primary_tap", progress: 1 };
  }

  if (input.elapsedMs >= holdMs && distance < threshold) {
    return { intent: "bloom_radial", progress: 1 };
  }

  return {
    intent: "idle",
    progress: Math.min(1, Math.max(distance / threshold, input.elapsedMs / holdMs)),
  };
}
