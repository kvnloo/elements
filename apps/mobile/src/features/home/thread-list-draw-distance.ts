/**
 * LegendList drawDistance (dp mounted beyond the viewport per side). Android 150 mounts ~14-15
 * rows (300 mounted ~18-20, the old 1000 ~40), which drove ~69% of populated Native+Unknown PSS;
 * iOS keeps 1000. R58c measured 150 vs 300 at -148 Views and -15.7 MB PSS.
 */
export const THREAD_LIST_V2_DRAW_DISTANCE_ANDROID = 150;
export const THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT = 1_000;

export function threadListV2DrawDistance(platformOS: string): number {
  return platformOS === "android"
    ? THREAD_LIST_V2_DRAW_DISTANCE_ANDROID
    : THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT;
}
