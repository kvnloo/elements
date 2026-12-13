import {
  colorToHexAlpha,
  flattenThemeColor,
  themeColorToNativeColor,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import { z0EdgeColor } from "../edgeSeparation";
import { colorWithAlphaHex } from "../glass/windowGlass";

/** What the share card needs to know about the live window behind the app. */
export interface ShareCardAppearance {
  readonly dark: boolean;
  /** The glass tint and the blur the backdrop uses; null for a solid window. */
  readonly glass: { readonly rootColor: string; readonly blurDp: number } | null;
  /** The user's photo backdrop, when one is set. Only drawn while glass is on. */
  readonly backdropPhotoUri: string | null;
}

/**
 * The card a block image is framed in, in the native `#RRGGBB` / `#RRGGBBAA` form. Sizes are
 * dp; the composer turns them into pixels. There is no watermark field: the card carries only
 * the block.
 */
export interface ThemedShareCardSpec {
  readonly backdropPhotoUri: string | null;
  readonly blurDp: number;
  readonly backdropTintColor: string | null;
  readonly fallbackBackgroundColor: string;
  readonly cardSurfaceColor: string;
  readonly cardBorderColor: string;
  readonly paddingDp: number;
  readonly cardPaddingDp: number;
  readonly cornerRadiusDp: number;
}

export const SHARE_CARD_PADDING_DP = 24;
export const SHARE_CARD_INNER_PADDING_DP = 16;
export const SHARE_CARD_CORNER_RADIUS_DP = 20;
// The same edge weights as the floating dock: a hairline that holds on pale and dark pages.
const EDGE_DARK_ALPHA = 0.16;
const EDGE_LIGHT_ALPHA = 0.12;

const HEX_PATTERN = /^#(?:[\da-f]{6}|[\da-f]{8})$/iu;

/**
 * Any theme color (hex, the rgb functions, OKLCH) as `#RRGGBB`, or `#RRGGBBAA` when
 * translucent; `fallback` when it has no hex form.
 */
export function toNativeHex(color: string, fallback: string): string {
  const native = colorToHexAlpha(themeColorToNativeColor(color.trim()));
  const short = /^#([\da-f])([\da-f])([\da-f])$/iu.exec(native);
  const hex = short
    ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
    : native;
  if (!HEX_PATTERN.test(hex)) return fallback;
  return hex.toLowerCase().replace(/^(#[\da-f]{6})ff$/u, "$1");
}

/**
 * Frames a block the way the live window looks: the photo blurred under the glass tint when
 * glass shows one, the flattened tint when glass has no photo, the theme's screen color for a
 * solid window. The card is the theme's card surface with the z0 hairline.
 */
export function buildThemedShareCardSpec(
  appearance: ShareCardAppearance,
  themeVariables: MobileThemeVariables,
): ThemedShareCardSpec {
  // Themes always define both; the card only steps in if the screen color cannot parse.
  const screen = toNativeHex(
    colorWithAlphaHex(themeVariables["--color-screen"], 1),
    colorToHexAlpha(themeColorToNativeColor(colorWithAlphaHex(themeVariables["--color-card"], 1))),
  );
  const glass = appearance.glass;
  const photo = glass ? appearance.backdropPhotoUri : null;
  const tint = glass ? toNativeHex(glass.rootColor, screen) : null;
  const fallbackBackgroundColor =
    glass && !photo && tint ? toNativeHex(flattenThemeColor(tint, screen), screen) : screen;
  const card = toNativeHex(themeVariables["--color-card"], fallbackBackgroundColor);
  // A translucent pane only reads as glass over the photo; anywhere else it flattens.
  const cardSurfaceColor = photo
    ? card
    : toNativeHex(flattenThemeColor(card, fallbackBackgroundColor), fallbackBackgroundColor);
  const opaqueSurface = toNativeHex(
    flattenThemeColor(cardSurfaceColor, fallbackBackgroundColor),
    fallbackBackgroundColor,
  );
  const cardBorderColor = toNativeHex(
    z0EdgeColor(
      themeVariables,
      appearance.dark,
      opaqueSurface,
      fallbackBackgroundColor,
      EDGE_DARK_ALPHA,
      EDGE_LIGHT_ALPHA,
    ),
    // No edge reads as the background itself.
    fallbackBackgroundColor,
  );
  return {
    backdropPhotoUri: photo,
    blurDp: photo && glass ? Math.max(0, glass.blurDp) : 0,
    backdropTintColor: photo ? tint : null,
    fallbackBackgroundColor,
    cardSurfaceColor,
    cardBorderColor,
    paddingDp: SHARE_CARD_PADDING_DP,
    cardPaddingDp: SHARE_CARD_INNER_PADDING_DP,
    cornerRadiusDp: SHARE_CARD_CORNER_RADIUS_DP,
  };
}
