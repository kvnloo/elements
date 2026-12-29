export type SwipeReleaseAction = "left-full" | "right-full" | "none";

export function resolveRightFullSwipeThreshold(actionWidth: number, fullSwipeWidth: number) {
  "worklet";
  return Math.max(actionWidth + 44, fullSwipeWidth * 0.42);
}

export function resolveSwipeReleaseAction(input: {
  readonly translation: number;
  readonly canceled: boolean;
  readonly leftFullSwipeEnabled: boolean;
  readonly leftFullSwipeThreshold: number;
  readonly rightFullSwipeEnabled: boolean;
  readonly rightFullSwipeThreshold: number;
}): SwipeReleaseAction {
  "worklet";
  if (input.canceled) return "none";
  if (input.rightFullSwipeEnabled && input.translation >= input.rightFullSwipeThreshold) {
    return "right-full";
  }
  if (input.leftFullSwipeEnabled && -input.translation >= input.leftFullSwipeThreshold) {
    return "left-full";
  }
  return "none";
}

export function resolveDismissTargetX(translation: number, rowWidth: number) {
  "worklet";
  return translation > 0 ? Math.max(translation, rowWidth) : Math.min(translation, -rowWidth);
}
