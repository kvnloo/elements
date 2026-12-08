/**
 * One word per meaning (Sound Atlas vocabulary). error is the only triple; keep and release
 * mirror each other. `androidConstant` is the API 34+ HapticFeedbackConstants fallback.
 */
export type HapticKind = "touch" | "land" | "press" | "keep" | "release" | "error" | "beat" | "bar";

export type HapticPrimitive =
  | "CLICK"
  | "TICK"
  | "LOW_TICK"
  | "THUD"
  | "SPIN"
  | "QUICK_RISE"
  | "SLOW_RISE"
  | "QUICK_FALL";

export interface HapticStep {
  readonly primitive: HapticPrimitive;
  readonly scale: number;
  readonly delayMs: number;
}

export interface HapticDescriptor {
  readonly kind: HapticKind;
  readonly androidConstant: number;
  readonly intensity: number;
  readonly composition: readonly HapticStep[];
}

/** `android.view.HapticFeedbackConstants` values used by the vocabulary. */
export const ANDROID_HAPTIC = {
  CLOCK_TICK: 4,
  CONTEXT_CLICK: 6,
  GESTURE_START: 12,
  CONFIRM: 16,
  REJECT: 17,
  SEGMENT_TICK: 26,
} as const;

const step = (primitive: HapticPrimitive, scale: number, delayMs = 0): HapticStep => ({
  primitive,
  scale,
  delayMs,
});

export const HAPTIC_VOCABULARY: Readonly<Record<HapticKind, HapticDescriptor>> = {
  touch: {
    kind: "touch",
    androidConstant: ANDROID_HAPTIC.CLOCK_TICK,
    intensity: 0.4,
    composition: [step("TICK", 0.45)],
  },
  land: {
    kind: "land",
    androidConstant: ANDROID_HAPTIC.CONTEXT_CLICK,
    intensity: 0.55,
    composition: [step("CLICK", 0.6)],
  },
  press: {
    kind: "press",
    androidConstant: ANDROID_HAPTIC.GESTURE_START,
    intensity: 0.8,
    composition: [step("QUICK_RISE", 0.5), step("THUD", 0.85, 18)],
  },
  keep: {
    kind: "keep",
    androidConstant: ANDROID_HAPTIC.CONFIRM,
    intensity: 0.8,
    composition: [step("CLICK", 0.55), step("CLICK", 0.9, 60)],
  },
  release: {
    kind: "release",
    androidConstant: ANDROID_HAPTIC.CONTEXT_CLICK,
    intensity: 0.6,
    composition: [step("CLICK", 0.9), step("QUICK_FALL", 0.45, 60)],
  },
  error: {
    kind: "error",
    androidConstant: ANDROID_HAPTIC.REJECT,
    intensity: 0.9,
    composition: [step("THUD", 0.7), step("THUD", 0.7, 40), step("THUD", 0.7, 40)],
  },
  beat: {
    kind: "beat",
    androidConstant: ANDROID_HAPTIC.SEGMENT_TICK,
    intensity: 0.35,
    composition: [step("LOW_TICK", 0.4)],
  },
  bar: {
    kind: "bar",
    androidConstant: ANDROID_HAPTIC.SEGMENT_TICK,
    intensity: 0.5,
    composition: [step("TICK", 0.6)],
  },
};

/** Older call sites keep their names; each maps to one word. */
export const HAPTIC_ALIASES: Readonly<Record<string, HapticKind>> = {
  detent: "touch",
  tick: "touch",
  select: "touch",
  cancel: "release",
  confirm: "keep",
  softError: "error",
};

/** A stronger word may cut a weaker one that is still playing; an equal or weaker word is dropped. */
export const HAPTIC_RANK: Readonly<Record<HapticKind, number>> = {
  touch: 0,
  beat: 1,
  land: 2,
  bar: 2,
  release: 3,
  press: 4,
  error: 5,
  keep: 5,
};

const SETTLE_MS = 20;

/** Rough wall time a descriptor occupies the motor. */
export function hapticSpanMs(descriptor: HapticDescriptor): number {
  const total = descriptor.composition.reduce((sum, item) => sum + 12 + item.delayMs, 0);
  return total + SETTLE_MS;
}

export function resolveHapticKind(name: string): HapticKind {
  if (name in HAPTIC_VOCABULARY) return name as HapticKind;
  return HAPTIC_ALIASES[name] ?? "touch";
}

/**
 * Priority preemption. `admit` returns true when the word may play now. While a word is still
 * running only a strictly stronger one may interrupt it, so a touch never cuts a keep's tail.
 */
export function createHapticArbiter() {
  let busyUntil = -Infinity;
  let busyRank = -1;
  return {
    admit(kind: HapticKind, nowMs: number): boolean {
      const rank = HAPTIC_RANK[kind];
      if (nowMs < busyUntil && rank <= busyRank) return false;
      busyRank = rank;
      busyUntil = nowMs + hapticSpanMs(HAPTIC_VOCABULARY[kind]);
      return true;
    },
  };
}
