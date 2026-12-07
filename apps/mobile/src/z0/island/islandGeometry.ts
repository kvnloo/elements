import type { CutoutRect, DisplayCutoutReading } from "../../../modules/z0-system-surfaces";

export interface IslandCutoutGeometry {
  readonly topPadding: number;
  readonly hasCenterCutout: boolean;
  readonly cutoutRect: CutoutRect | null;
  readonly cutoutCenterX: number | null;
  readonly islandWidth: number;
  readonly statusDotOffsetY: number;
}

const ISLAND_BASE_WIDTH = 224;
const ISLAND_WITH_WING_WIDTH = 264;
const MIN_TOP_PADDING = 6;
const CUTOUT_GAP_DP = 4;

/**
 * Resolves cutout-hugging geometry so `ElementsIsland` sits just below a center punch-hole
 * without colliding with status bar glyphs, falling back cleanly when no cutout exists.
 */
export function resolveIslandCutoutGeometry(input: {
  readonly reading: DisplayCutoutReading | null;
  readonly safeTopInset: number;
  readonly windowWidth: number;
  readonly hasLiveWing: boolean;
}): IslandCutoutGeometry {
  const { reading, safeTopInset, windowWidth, hasLiveWing } = input;
  const rects = reading?.supported ? reading.rects : [];
  const winW = reading?.windowWidth && reading.windowWidth > 0 ? reading.windowWidth : windowWidth;
  const topRects = rects.filter((rect) => rect.y <= Math.max(safeTopInset, 40) && rect.height > 0);
  const centerCutout =
    topRects.find((rect) => {
      const center = rect.x + rect.width / 2;
      return Math.abs(center - winW / 2) <= Math.max(36, winW * 0.14);
    }) ?? null;

  const topClearance = Math.max(
    safeTopInset,
    reading?.statusBarTop ?? 0,
    reading?.safeInsetTop ?? 0,
    centerCutout ? centerCutout.y + centerCutout.height : 0,
  );

  const desiredWidth = hasLiveWing ? ISLAND_WITH_WING_WIDTH : ISLAND_BASE_WIDTH;
  const islandWidth = Math.min(desiredWidth, Math.max(176, windowWidth - 32));

  return {
    topPadding: Math.max(MIN_TOP_PADDING, Math.round(topClearance + CUTOUT_GAP_DP)),
    hasCenterCutout: centerCutout !== null,
    cutoutRect: centerCutout,
    cutoutCenterX: centerCutout ? centerCutout.x + centerCutout.width / 2 : null,
    islandWidth,
    statusDotOffsetY: centerCutout ? Math.max(2, Math.round(centerCutout.y)) : 8,
  };
}
