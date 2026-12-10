/**
 * LegendList drawDistance (dp mounted beyond the viewport per side). Android 300 mounts ~18-20
 * rows instead of ~40, which drove ~69% of populated Native+Unknown PSS; iOS keeps 1000.
 */
export const THREAD_LIST_V2_DRAW_DISTANCE_ANDROID = 300;
export const THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT = 1_000;

export function threadListV2DrawDistance(platformOS: string): number {
  return platformOS === "android"
    ? THREAD_LIST_V2_DRAW_DISTANCE_ANDROID
    : THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT;
}
