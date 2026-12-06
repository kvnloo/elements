/**
 * Biometric resume lock policy. Pure state machine; the host feeds it app-state edges and prompt
 * results. The lock engages only after the app has been in the background longer than
 * `graceMs`, so a quick app switch or a share-sheet round trip never prompts.
 */
export const RESUME_GRACE_MS = 30_000;

export type ResumeLockState =
  | { readonly kind: "unlocked"; readonly backgroundedAt: number | null }
  | { readonly kind: "locked" }
  | { readonly kind: "prompting" };

export type ResumeLockEvent =
  | { readonly type: "background"; readonly at: number }
  | { readonly type: "foreground"; readonly at: number }
  | { readonly type: "prompt-started" }
  | {
      readonly type: "prompt-result";
      readonly result: "success" | "cancelled" | "failed" | "unavailable";
    };

export const INITIAL_RESUME_LOCK: ResumeLockState = { kind: "unlocked", backgroundedAt: null };

/**
 * `enabled` is the owner's preference AND device capability (`canAuthenticate`). When false the
 * lock never engages, so a device without enrolled credentials cannot lock the owner out.
 * `unavailable` unlocks for the same reason; `cancelled`/`failed` stay locked and can retry.
 */
export function reduceResumeLock(
  state: ResumeLockState,
  event: ResumeLockEvent,
  enabled: boolean,
  graceMs: number = RESUME_GRACE_MS,
): ResumeLockState {
  if (!enabled) return INITIAL_RESUME_LOCK;
  switch (event.type) {
    case "background":
      return state.kind === "unlocked" ? { kind: "unlocked", backgroundedAt: event.at } : state;
    case "foreground":
      return state.kind === "unlocked" &&
        state.backgroundedAt !== null &&
        event.at - state.backgroundedAt > graceMs
        ? { kind: "locked" }
        : state.kind === "unlocked"
          ? INITIAL_RESUME_LOCK
          : state;
    case "prompt-started":
      return state.kind === "locked" ? { kind: "prompting" } : state;
    case "prompt-result":
      if (state.kind !== "prompting") return state;
      return event.result === "success" || event.result === "unavailable"
        ? INITIAL_RESUME_LOCK
        : { kind: "locked" };
  }
}

/** Content is hidden in every state except unlocked. */
export const isContentCovered = (state: ResumeLockState): boolean => state.kind !== "unlocked";
