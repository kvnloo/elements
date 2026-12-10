// Android accessibility bounds ignore Pressable hitSlop, so the handle itself must be >= 44dp tall.
export const THREADS_HANDLE_MIN_HEIGHT = 44;

export const threadsHandleStyle = (bottomClearance: number) =>
  ({
    position: "absolute",
    left: 0,
    right: 0,
    bottom: bottomClearance + 6,
    minHeight: THREADS_HANDLE_MIN_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  }) as const;
