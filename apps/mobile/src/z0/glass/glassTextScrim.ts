import type { TextStyle, ViewStyle } from "react-native";

/**
 * Text on the clear glass scene is only audited as readable over `glassTextScrim`
 * (themeContrastAudit). Each surface paints a rounded scrim that bleeds past its content via
 * negative margins, so layout never shifts (the feed's fixed row heights hold) and every gutter
 * between surfaces stays bare glass (Astra Invariant #4).
 */
export type GlassTextScrimShape = "pill" | "card" | "band";

export const GLASS_TEXT_SCRIM_SHAPES = {
  pill: { radius: 999, bleedX: 10, bleedY: 3 },
  card: { radius: 18, bleedX: 12, bleedY: 8 },
  band: { radius: 14, bleedX: 10, bleedY: 0 },
} as const satisfies Record<
  GlassTextScrimShape,
  { radius: number; bleedX: number; bleedY: number }
>;

/** Horizontal bleed of a text plate: padding cancelled by a negative margin, so text never moves. */
export const GLASS_TEXT_PLATE_BLEED = 4;

/**
 * Compact plate painted on the text node itself, never a full-width slab, and adds no view.
 * `block` (column parents that stretch) hugs the glyphs with `alignSelf: "flex-start"`; `inline`
 * (row, centered or end-aligned parents, which already size text to its content) keeps the
 * parent's cross-axis alignment. The bleed is padding cancelled by margin, so text never moves.
 * Undefined when glass is off, so the solid tree and layout are unchanged.
 */
export function glassTextPlateStyle(
  scrim: string | undefined,
  placement: "block" | "inline" = "block",
): TextStyle | undefined {
  if (scrim === undefined) return undefined;
  return {
    backgroundColor: scrim,
    borderRadius: 6,
    ...(placement === "block" ? { alignSelf: "flex-start" as const } : {}),
    marginHorizontal: -GLASS_TEXT_PLATE_BLEED,
    paddingHorizontal: GLASS_TEXT_PLATE_BLEED,
    overflow: "hidden",
  };
}

export function glassTextScrimStyle(
  scrim: string | undefined,
  shape: GlassTextScrimShape,
): ViewStyle | undefined {
  if (scrim === undefined) return undefined;
  const { radius, bleedX, bleedY } = GLASS_TEXT_SCRIM_SHAPES[shape];
  return {
    backgroundColor: scrim,
    borderRadius: radius,
    marginHorizontal: -bleedX,
    paddingHorizontal: bleedX,
    marginVertical: -bleedY,
    paddingVertical: bleedY,
  };
}

const GLASS_ROW_LAYER_GAP = 2;

/** Feed row backdrop: an absolute layer, so row heights never change and a sliver of glass shows between rows. */
export function glassTextScrimLayerStyle(scrim: string | undefined): ViewStyle | undefined {
  if (scrim === undefined) return undefined;
  const { radius, bleedX } = GLASS_TEXT_SCRIM_SHAPES.band;
  return {
    position: "absolute",
    top: GLASS_ROW_LAYER_GAP,
    bottom: GLASS_ROW_LAYER_GAP,
    left: -bleedX,
    right: -bleedX,
    borderRadius: radius,
    backgroundColor: scrim,
  };
}

/** Resting fill for a text surface: the local scrim in glass mode, else the solid fallback. */
export function glassTextScrimBackground(scrim: string | undefined, fallback: string): string {
  return scrim ?? fallback;
}
