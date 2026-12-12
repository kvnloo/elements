import { requireOptionalNativeModule } from "expo";

/** A PNG the native module wrote to the cache, with its size in pixels. */
export interface NativeImageFile {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
}

export interface ComposeThemedCardOptions {
  readonly blockPngUri: string;
  readonly backdropPhotoUri?: string;
  readonly blurDp: number;
  readonly backdropTintColor?: string;
  readonly fallbackBackgroundColor: string;
  readonly cardSurfaceColor: string;
  readonly cardBorderColor: string;
  readonly paddingPx: number;
  readonly cardPaddingPx: number;
  readonly cornerRadiusPx: number;
  readonly scale: number;
}

interface Z0ShareImageModule {
  copyImageToClipboard(fileUri: string): Promise<void>;
  captureViewToPng(viewTag: number, options: { maxWidthPx?: number }): Promise<NativeImageFile>;
  composeThemedCardPng(options: ComposeThemedCardOptions): Promise<NativeImageFile>;
}

const NativeShareImage = requireOptionalNativeModule<Z0ShareImageModule>("Z0ShareImage");

// Builds from before the module ship without it; the image menu items stay hidden there.
export const isShareImageAvailable = NativeShareImage !== null;

function native(): Z0ShareImageModule {
  if (!NativeShareImage) throw new Error("This build cannot make images yet.");
  return NativeShareImage;
}

/** Puts the PNG on the clipboard as an image. */
export function copyImageToClipboard(fileUri: string): Promise<void> {
  return native().copyImageToClipboard(fileUri);
}

/** The view's full bounds, including what its parent clips, capped at 4096px on the long side. */
export function captureViewToPng(
  viewTag: number,
  options: { readonly maxWidthPx?: number } = {},
): Promise<NativeImageFile> {
  return native().captureViewToPng(viewTag, { ...options });
}

/** Draws the block onto the themed card: backdrop, tint, card and hairline, then the block. */
export function composeThemedCardPng(options: ComposeThemedCardOptions): Promise<NativeImageFile> {
  return native().composeThemedCardPng(options);
}
