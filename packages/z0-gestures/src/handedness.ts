export type HandednessPreference = "right" | "left" | "auto";
export type ThumbSide = "right" | "left";

export interface ThumbLayout {
  readonly side: ThumbSide;
  readonly opposite: ThumbSide;
  readonly isLeft: boolean;
  readonly flexDirection: "row" | "row-reverse";
  readonly alignSelf: "flex-end" | "flex-start";
  readonly edgeSide: "right" | "left";
}

export function parseHandedness(raw: unknown): HandednessPreference {
  if (raw === "left" || raw === "right" || raw === "auto") return raw;
  return "right";
}

export function resolveHandedness(
  preference: HandednessPreference,
  systemHint?: ThumbSide | null,
): ThumbSide {
  if (preference === "left" || preference === "right") return preference;
  return systemHint === "left" ? "left" : "right";
}

export function flipThumbSide(side: ThumbSide): ThumbSide {
  return side === "left" ? "right" : "left";
}

/** Keeps the primary hub last in JSX so right-handed puts it at bottom-right and left-handed mirrors to bottom-left. */
export function thumbLayout(side: ThumbSide): ThumbLayout {
  const isLeft = side === "left";
  return {
    side,
    opposite: isLeft ? "right" : "left",
    isLeft,
    flexDirection: isLeft ? "row-reverse" : "row",
    alignSelf: isLeft ? "flex-start" : "flex-end",
    edgeSide: isLeft ? "left" : "right",
  };
}

export function mirrorThumbOffset(dx: number, isLeft: boolean): number {
  "worklet";
  return isLeft ? -dx : dx;
}
