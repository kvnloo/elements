import { mixHex, type DesktopColors } from "../glass/desktopColors";

const TONES = [0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000] as const;

/** Tone 0 is white, 500 the seed, 1000 black, matching the order of Android's system ramps. */
function ramp(prefix: string, seed: string): Array<[string, string]> {
  return TONES.map((tone) => [
    `${prefix}_${tone}`,
    tone <= 500
      ? mixHex("#ffffff", seed, tone / 500)
      : mixHex(seed, "#000000", (tone - 500) / 500),
  ]);
}

/**
 * Maps a Pywal palette onto the Android 12 system colour resources a widget can reference, for
 * AppWidgetHostView.setColorResources. Widgets that use fixed colours are unaffected.
 */
export function widgetPalette(colors: DesktopColors): Record<string, string> {
  const secondary = colors.secondary ?? colors.primary;
  return Object.fromEntries([
    ...ramp("system_accent1", colors.primary),
    ...ramp("system_accent2", secondary),
    ...ramp("system_accent3", colors.tertiary ?? secondary),
    ...ramp("system_neutral1", colors.surface),
    ...ramp("system_neutral2", colors.surfaceVariant ?? colors.surface),
  ]);
}
