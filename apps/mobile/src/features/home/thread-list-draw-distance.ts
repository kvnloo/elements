/**
 * LegendList drawDistance (dp mounted beyond the viewport per side). The window is
 * viewport + 2 * drawDistance (split 0.5/1.5 by scroll direction), so Android 250 mounts ~20 rows
 * on a ~890 dp viewport at ~66 dp per row. At 150 it mounted ~16 and every swipe recycled ~10 rows.
 * iOS keeps 1000.
 */
export const THREAD_LIST_V2_DRAW_DISTANCE_ANDROID = 250;
export const THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT = 1_000;

export function threadListV2DrawDistance(platformOS: string): number {
  return platformOS === "android"
    ? THREAD_LIST_V2_DRAW_DISTANCE_ANDROID
    : THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT;
}
