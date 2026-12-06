import type { MaterialYouPalettes } from "../../lib/materialYouPalette";
import { desktopColorsToPalettes, parseDesktopColors } from "./desktopColors";
import { isDegenerateSeed, resolvePywal, type PywalResult } from "./pywalPipeline";

export interface PywalSourceInputs {
  /** Persisted/broadcast JSON from the native receiver (`SET_COLORS`, wallpaper extraction). */
  readonly desktopJson: string | null;
  /** One UI `system_accent1` seed; `null` when dynamic colour is unavailable. */
  readonly oneUiPrimary: string | null;
  readonly matchMyScreenOptIn: boolean;
  /** Colours quantized from an explicit Match-My-Screen capture, if one has been taken. */
  readonly matchMyScreen: ReadonlyArray<string> | null;
}

function parseJson(json: string | null) {
  if (!json) return null;
  try {
    return parseDesktopColors(JSON.parse(json));
  } catch {
    return null;
  }
}

/**
 * The "desktop" theme slot. A pushed desktop palette is the user's explicit choice, so the
 * One UI accent is only offered to the resolver when no usable desktop palette exists;
 * black seeds are rejected by the resolver either way and never reach a later step.
 */
export function resolveGlassSource(input: PywalSourceInputs): {
  readonly result: PywalResult;
  readonly palettes: MaterialYouPalettes;
} {
  const desktop = parseJson(input.desktopJson);
  const hasDesktop = desktop !== null && !isDegenerateSeed(desktop.primary);
  const result = resolvePywal({
    desktop,
    oneUiAccent1: !hasDesktop && input.oneUiPrimary ? [input.oneUiPrimary] : null,
    matchMyScreen: input.matchMyScreen,
    matchMyScreenOptIn: input.matchMyScreenOptIn,
  });
  return { result, palettes: desktopColorsToPalettes(result.colors)! };
}
