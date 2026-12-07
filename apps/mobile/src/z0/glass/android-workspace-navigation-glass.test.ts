import { describe, expect, it } from "vite-plus/test";

import { flattenThemeColor, MOBILE_THEME_IDS } from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";
import { contrast as ratio, over, parse, TEXT_CONTRAST_MINIMUM } from "./themeContrastAudit";
import { resolveReadableTheme, resolveWindowGlassPlan, type WindowGlassMode } from "./windowGlass";
import { androidWorkspaceNavigationColors } from "../../features/layout/workspace/android-workspace-navigation-colors";
import {
  GLASS_PILL_CONTENT_GHOST_MAX,
  glassPillAlpha,
  glassPillContentGhost,
} from "./navigationGlass";

function luminance(hex: string) {
  const channels = hex
    .slice(1, 7)
    .match(/.{2}/g)!
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(first: string, second: string) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Every text and icon color a row can paint under the pill (J4 audit list).
const CONTENT_ROLES = [
  "--color-foreground",
  "--color-foreground-secondary",
  "--color-foreground-muted",
  "--color-icon",
  "--color-primary",
  "--color-primary-text",
  "--color-md-body",
  "--color-md-link",
] as const;

const GLASS: ReadonlyArray<readonly [WindowGlassMode, boolean]> = [
  ["clear", false],
  ["frosted", false],
  ["frosted", true],
];

const CASES = MOBILE_THEME_IDS.flatMap((themeId) =>
  (["light", "dark"] as const).flatMap((appearance) =>
    GLASS.map(([mode, blur]) => ({
      name: `${themeId} ${appearance} ${mode}${blur ? " (blur)" : ""}`,
      themeId,
      appearance,
      mode,
      blur,
    })),
  ),
);

describe("Android floating navigation pill on window glass", () => {
  it.each(CASES)("$name: the pill is a see-through pane", ({ themeId, appearance, mode, blur }) => {
    const plan = resolveWindowGlassPlan(mode, blur)!;
    const theme = resolveReadableTheme(
      getMobileThemeRuntimeVariables(themeId, appearance, "android"),
      plan,
    );
    const rootColor = theme.glassRootColor!;
    const colors = androidWorkspaceNavigationColors(theme.variables, false, true, {
      pane: plan.pane,
      rootColor,
    });

    // Still a glass pane (8-digit hex), never thinner than the other panes.
    expect(colors.containerColor).toMatch(/^#[\da-f]{8}$/iu);
    const alpha = Number.parseInt(colors.containerColor.slice(7, 9), 16) / 255;
    expect(alpha).toBeGreaterThanOrEqual(Math.round(plan.pane * 255) / 255);

    // Where the pill can land: the root tint over black or white wallpaper, bare or over a card.
    const surfaces = ["#000000", "#ffffff"].flatMap((wallpaper) => {
      const tinted = flattenThemeColor(rootColor, wallpaper);
      return [tinted, flattenThemeColor(theme.variables["--color-grouped-card"], tinted)];
    });
    const pills = surfaces.map((surface) => flattenThemeColor(colors.containerColor, surface));
    for (const pill of pills) {
      expect(
        contrast(colors.unselectedColor, pill),
        `unselected on ${pill}`,
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MINIMUM);
      expect(contrast(colors.indicatorColor, pill), `indicator on ${pill}`).toBeGreaterThanOrEqual(
        1.5,
      );
    }
    expect(contrast(colors.selectedColor, colors.indicatorColor)).toBeGreaterThanOrEqual(
      TEXT_CONTRAST_MINIMUM,
    );
  });

  it.each(CASES)(
    "$name: rows scrolling under the pill don't read through it",
    ({ themeId, appearance, mode, blur }) => {
      const plan = resolveWindowGlassPlan(mode, blur)!;
      const theme = resolveReadableTheme(
        getMobileThemeRuntimeVariables(themeId, appearance, "android"),
        plan,
      );
      const glass = { pane: plan.pane, rootColor: theme.glassRootColor! };
      const colors = androidWorkspaceNavigationColors(theme.variables, false, true, glass);
      const fill = parse(colors.containerColor)!;

      // Text and icons under the pill, over every backdrop it can sit on, stay a faint ghost.
      // Measured on the stored 8-bit alpha with unrounded blends, with no tolerance.
      const root = parse(glass.rootColor)!;
      const card = parse(theme.variables["--color-grouped-card"])!;
      const surfaces = ([0, 255] as const).flatMap((level) => {
        const tinted = over(root, [level, level, level]);
        return [tinted, over(card, tinted)];
      });
      for (const surface of surfaces) {
        const pill = over(fill, surface);
        for (const role of CONTENT_ROLES) {
          const content = parse(theme.variables[role])!;
          expect(
            ratio(over(fill, over(content, surface)), pill),
            `${role} under the pill on ${surface.join(",")}`,
          ).toBeLessThanOrEqual(GLASS_PILL_CONTENT_GHOST_MAX);
        }
      }
      // The stored alpha is the solved one, and no thicker than needed: one 8-bit step thinner
      // would let the content read again.
      const chosen = glassPillAlpha(theme.variables, glass);
      expect(chosen).toBe(fill[3]);
      if (chosen > Math.round(plan.pane * 255) / 255) {
        expect(glassPillContentGhost(theme.variables, glass, chosen - 1 / 255)).toBeGreaterThan(
          GLASS_PILL_CONTENT_GHOST_MAX,
        );
      }
    },
  );

  it("keeps the solid pill opaque and unchanged without glass", () => {
    for (const themeId of MOBILE_THEME_IDS) {
      for (const appearance of ["light", "dark"] as const) {
        const variables = getMobileThemeRuntimeVariables(themeId, appearance, "android");
        const solid = androidWorkspaceNavigationColors(variables, false, true);
        expect(solid.containerColor).toMatch(/^#[\da-f]{6}$/iu);
        expect(androidWorkspaceNavigationColors(variables, false, true, undefined)).toEqual(solid);
      }
    }
  });

  it("leaves the rail and the docked bar alone in glass mode", () => {
    const plan = resolveWindowGlassPlan("frosted", true)!;
    const theme = resolveReadableTheme(
      getMobileThemeRuntimeVariables(MOBILE_THEME_IDS[0], "dark", "android"),
      plan,
    );
    const glass = { pane: plan.pane, rootColor: theme.glassRootColor! };
    for (const rail of [true, false]) {
      expect(androidWorkspaceNavigationColors(theme.variables, rail, false, glass)).toEqual(
        androidWorkspaceNavigationColors(theme.variables, rail, false),
      );
    }
  });
});
