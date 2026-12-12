import {
  useCallback,
  useMemo,
  useSyncExternalStore,
  type ComponentRef,
  type RefObject,
} from "react";
import { findNodeHandle, type View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { readBackdropPhotoUri, subscribeBackdropPhotoUri } from "../glass/native-window-glass";
import { blurStrengthToDp, resolveWindowGlassPlan } from "../glass/windowGlass";
import { composeThemedShareImage } from "./composeShareImage";
import { tryCopyImageWithHaptic } from "./copyImageWithHaptic";
import { captureViewToPng, isShareImageAvailable } from "./nativeShareImage";
import { tryShareImageWithHaptic } from "./shareImageWithHaptic";
import { buildThemedShareCardSpec, type ShareCardAppearance } from "./themedShareCard";

/** Produces the block's own PNG (no card yet); the hook frames it. */
export type BlockPngSource = () => Promise<string>;

export interface BlockImageShare {
  /** False on builds without the native image module; callers hide the menu items. */
  readonly available: boolean;
  readonly copyImage: (source: BlockPngSource, target: string) => Promise<boolean>;
  readonly shareImage: (
    source: BlockPngSource,
    target: string,
    sourceIdentifier?: string,
  ) => Promise<boolean>;
}

/** A mounted host view (View, Pressable) that an image capture can find by its tag. */
export type CaptureTarget = ComponentRef<typeof View>;

/** Captures a mounted view, whole, as a PNG. The view must not be collapsable. */
export async function captureMountedView(ref: RefObject<CaptureTarget | null>): Promise<string> {
  const tag = ref.current ? findNodeHandle(ref.current) : null;
  if (tag == null) throw new Error("The block is no longer on screen.");
  return (await captureViewToPng(tag)).uri;
}

/** Copy and share for a block image, framed in a card that matches the live window. */
export function useBlockImageShare(): BlockImageShare {
  const {
    themeAppearance,
    themeVariables,
    glassRootColor,
    windowGlass,
    windowGlassAvailable,
    windowGlassBlurSupported,
    windowGlassBlurStrength,
    windowGlassIntensity,
  } = useAppearancePreferences();
  const backdropPhotoUri = useSyncExternalStore(
    subscribeBackdropPhotoUri,
    readBackdropPhotoUri,
    readBackdropPhotoUri,
  );

  const spec = useMemo(() => {
    const glassOn = windowGlassAvailable && windowGlass !== "off" && Boolean(glassRootColor);
    const plan = glassOn
      ? resolveWindowGlassPlan(
          windowGlass,
          windowGlassBlurSupported,
          windowGlassIntensity,
          windowGlassBlurStrength,
        )
      : null;
    // Same blur the backdrop draws: a photo without system blur gets the software radius.
    const blurDp =
      backdropPhotoUri && !windowGlassBlurSupported
        ? blurStrengthToDp(windowGlassBlurStrength)
        : (plan?.blurDp ?? 0);
    const appearance: ShareCardAppearance = {
      dark: themeAppearance === "dark",
      glass: glassOn && glassRootColor ? { rootColor: glassRootColor, blurDp } : null,
      backdropPhotoUri,
    };
    return buildThemedShareCardSpec(appearance, themeVariables);
  }, [
    backdropPhotoUri,
    glassRootColor,
    themeAppearance,
    themeVariables,
    windowGlass,
    windowGlassAvailable,
    windowGlassBlurStrength,
    windowGlassBlurSupported,
    windowGlassIntensity,
  ]);

  const framed = useCallback(
    async (source: BlockPngSource) => (await composeThemedShareImage(await source(), spec)).uri,
    [spec],
  );

  const copyImage = useCallback(
    (source: BlockPngSource, target: string) => tryCopyImageWithHaptic(framed(source), { target }),
    [framed],
  );
  const shareImage = useCallback(
    (source: BlockPngSource, target: string, sourceIdentifier?: string) =>
      tryShareImageWithHaptic(framed(source), {
        target,
        ...(sourceIdentifier ? { sourceIdentifier } : {}),
      }),
    [framed],
  );

  return useMemo(
    () => ({ available: isShareImageAvailable, copyImage, shareImage }),
    [copyImage, shareImage],
  );
}
