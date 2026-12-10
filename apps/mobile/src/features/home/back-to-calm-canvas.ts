/**
 * Min touch-target height (dp) of the "✦ Ideas" back-to-calm-canvas pill on the Home thread list.
 * 46, not 44: at the S22+ 420 dpi scale (2.625 px/dp) 44 dp = 115.5 px floors to 115 px = 43.81 dp,
 * under the 44 dp A1 floor, while 46 dp = 120.75 px floors to 120 px = 45.7 dp and clears it on
 * every density.
 */
export const BACK_TO_CALM_CANVAS_MIN_HEIGHT = 46;
