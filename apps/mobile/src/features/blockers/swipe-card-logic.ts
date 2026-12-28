const COMMIT_FRACTION = 0.35;
const FLICK_VELOCITY = 900;
const FLICK_FRACTION = 0.15;
const FALLBACK_LEAVE_WIDTH = 360;
const LEAVE_OVERDRAW = 24;

export type SwipeSide = "left" | "right";
export type SwipeTone = "good" | "bad" | "neutral";

/** Guard against double-starting a programmatic leave while already locked or animating out. */
export function canStartSwipeLeave(locked: boolean, leaving: boolean): boolean {
  return !locked && !leaving;
}

/** Off-screen travel distance; falls back to a full card width if pressed before onLayout fires. */
export function resolveSwipeLeaveDistance(cardWidth: number): number {
  "worklet";
  return (cardWidth > 0 ? cardWidth : FALLBACK_LEAVE_WIDTH) + LEAVE_OVERDRAW;
}

/** Computes dragged x translation, ignoring stray gesture updates once a leave has started. */
export function resolveSwipeDragTranslation(input: {
  readonly leaving: boolean;
  readonly translationX: number;
  readonly leftEnabled: boolean;
  readonly rightEnabled: boolean;
}): number | null {
  "worklet";
  if (input.leaving) return null;
  const enabled = input.translationX > 0 ? input.rightEnabled : input.leftEnabled;
  return enabled ? input.translationX : input.translationX / 4;
}

/** Decides whether releasing a drag commits a swipe, snaps back, or is ignored during an active leave. */
export function resolveSwipeRelease(input: {
  readonly leaving: boolean;
  readonly canceled: boolean;
  readonly cardWidth: number;
  readonly translationX: number;
  readonly velocityX: number;
  readonly leftEnabled: boolean;
  readonly rightEnabled: boolean;
}):
  | { readonly kind: "ignore" }
  | { readonly kind: "commit"; readonly side: SwipeSide; readonly targetX: number }
  | { readonly kind: "snap-back" } {
  "worklet";
  if (input.leaving) return { kind: "ignore" };
  const distance = Math.abs(input.translationX);
  const side: SwipeSide = input.translationX > 0 ? "right" : "left";
  const flicked =
    input.cardWidth > 0 &&
    distance > input.cardWidth * FLICK_FRACTION &&
    Math.abs(input.velocityX) > FLICK_VELOCITY &&
    input.translationX * input.velocityX > 0;
  if (
    !input.canceled &&
    input.cardWidth > 0 &&
    (side === "right" ? input.rightEnabled : input.leftEnabled) &&
    (distance > input.cardWidth * COMMIT_FRACTION || flicked)
  ) {
    return {
      kind: "commit",
      side,
      targetX: (side === "right" ? 1 : -1) * (input.cardWidth + LEAVE_OVERDRAW),
    };
  }
  return { kind: "snap-back" };
}

/** Maps a Reanimated withTiming completion flag to either committing or resetting card state. */
export function resolveSwipeAnimationOutcome(finished: boolean | undefined): "finish" | "reset" {
  "worklet";
  return finished ? "finish" : "reset";
}

/** Resolves the pill label and tone, letting a programmatic button override a disabled-swipe hint. */
export function resolveDragLabelPresentation(input: {
  readonly actionLabel: string;
  readonly actionTone: SwipeTone;
  readonly actionEnabled: boolean;
  readonly overrideLabel: string | null;
}): { readonly label: string; readonly tone: SwipeTone } {
  const showOverride = input.overrideLabel !== null && !input.actionEnabled;
  return {
    label: showOverride ? input.overrideLabel : input.actionLabel,
    tone: input.actionEnabled || showOverride ? input.actionTone : "neutral",
  };
}

/** Runs the committed action and resets card state if it returns false or throws while mounted. */
export async function runSwipeCardFinish(input: {
  readonly run: () => boolean | Promise<boolean>;
  readonly isMounted: () => boolean;
  readonly onReset: () => void;
}): Promise<void> {
  let gone = false;
  try {
    gone = await input.run();
  } catch (error) {
    if (input.isMounted()) input.onReset();
    throw error;
  }
  if (!gone && input.isMounted()) input.onReset();
}
