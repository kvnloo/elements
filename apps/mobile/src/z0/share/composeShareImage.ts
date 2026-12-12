import { PixelRatio } from "react-native";

import { composeThemedCardPng, type NativeImageFile } from "./nativeShareImage";
import type { ThemedShareCardSpec } from "./themedShareCard";

/** Frames a captured block PNG in the themed card, at the screen's pixel density. */
export function composeThemedShareImage(
  blockPngUri: string,
  spec: ThemedShareCardSpec,
): Promise<NativeImageFile> {
  const scale = PixelRatio.get();
  return composeThemedCardPng({
    blockPngUri,
    ...(spec.backdropPhotoUri ? { backdropPhotoUri: spec.backdropPhotoUri } : {}),
    ...(spec.backdropTintColor ? { backdropTintColor: spec.backdropTintColor } : {}),
    blurDp: spec.blurDp,
    fallbackBackgroundColor: spec.fallbackBackgroundColor,
    cardSurfaceColor: spec.cardSurfaceColor,
    cardBorderColor: spec.cardBorderColor,
    paddingPx: Math.round(spec.paddingDp * scale),
    cardPaddingPx: Math.round(spec.cardPaddingDp * scale),
    cornerRadiusPx: Math.round(spec.cornerRadiusDp * scale),
    scale,
  });
}
