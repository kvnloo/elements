export interface PoolSegmentBadgeLayout {
  readonly align: "center" | "left" | "right";
  readonly offsetPx: number;
}

const BADGE_MIN_WIDTH_PX = 22;
const PACE_CLEARANCE_PX = 8;

/**
 * Keeps pooled limit segment index micro-pills clear of the vertical pace tick line.
 * When `timeLeftPercent` falls near center (`28..72%`), pushes the badge into the wider side.
 */
export function resolvePoolSegmentBadgeLayout(
  timeLeftPercent: number | null,
  segmentWidth: number,
): PoolSegmentBadgeLayout {
  if (timeLeftPercent === null || !Number.isFinite(timeLeftPercent) || segmentWidth < 36) {
    return { align: "center", offsetPx: 0 };
  }
  const clamped = Math.max(0, Math.min(100, timeLeftPercent));
  if (Math.abs(clamped - 50) >= 22) {
    return { align: "center", offsetPx: 0 };
  }
  const tickX = (clamped / 100) * segmentWidth;
  const leftSpace = tickX;
  const rightSpace = segmentWidth - tickX;
  if (rightSpace >= leftSpace && rightSpace >= BADGE_MIN_WIDTH_PX + PACE_CLEARANCE_PX) {
    return {
      align: "right",
      offsetPx: Math.max(4, Math.min(8, Math.floor((rightSpace - BADGE_MIN_WIDTH_PX) / 2))),
    };
  }
  if (leftSpace >= BADGE_MIN_WIDTH_PX + PACE_CLEARANCE_PX) {
    return {
      align: "left",
      offsetPx: Math.max(4, Math.min(8, Math.floor((leftSpace - BADGE_MIN_WIDTH_PX) / 2))),
    };
  }
  return { align: "center", offsetPx: 0 };
}
