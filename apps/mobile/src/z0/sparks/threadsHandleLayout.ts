// Android accessibility bounds ignore Pressable hitSlop, so the handle itself must be >= 44dp tall.
// 46 (not 44): at 420dpi (2.625x) 44dp lays out as 115.5px -> 115px = 43.8dp, under the 44dp A1 floor.
export const THREADS_HANDLE_MIN_HEIGHT = 46;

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
