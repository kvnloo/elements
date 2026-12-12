import type { ViewStyle } from "react-native";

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

/** Card inset on the glass Home list: wider gutters than the solid list so glass shows between rows. */
export const GLASS_ROW_CARD_GUTTER = { marginHorizontal: 12, marginVertical: 4 } as const;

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
