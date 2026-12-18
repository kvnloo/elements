/**
 * LegendList drawDistance (dp mounted beyond the viewport per side). Android 150 mounts roughly half
 * the rows of 300 (~26-29 observed in R58a traces; ~18-20 documented), which drove ~69% of populated Native+Unknown PSS; iOS keeps 1000.
 */
export const THREAD_LIST_V2_DRAW_DISTANCE_ANDROID = 150;
export const THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT = 1_000;

export function threadListV2DrawDistance(platformOS: string): number {
  return platformOS === "android"
    ? THREAD_LIST_V2_DRAW_DISTANCE_ANDROID
    : THREAD_LIST_V2_DRAW_DISTANCE_DEFAULT;
}
