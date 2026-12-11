/**
 * Android header band surface. A sheet's header sits on the sheet's own surface so the band and the
 * body below it read as one panel (R32 audit P1-4/P1-5); full-screen pages keep the toolbar tone.
 */
export function androidHeaderSurfaceClass(inSheet: boolean): "bg-sheet-solid" | "bg-header" {
  return inSheet ? "bg-sheet-solid" : "bg-header";
}

/** Backdrop behind a `ScreenContent` card: the toolbar tone, or the sheet surface when seamless. */
export function screenContentBackdropClass(seamless: boolean): "bg-sheet-solid" | "bg-header" {
  return seamless ? "bg-sheet-solid" : "bg-header";
}
