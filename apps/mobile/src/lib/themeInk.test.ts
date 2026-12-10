import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { themeColorContrastRatio, flattenThemeColor, themeColorWithAlpha } from "./mobileTheme";
import { readGeneratedMobileThemeVariables } from "./mobileTheme.test-support";
import {
  MIN_INK_CONTRAST,
  MONOGRAM_TINT_ALPHA,
  monogramInk,
  nativeSheetColors,
  solidButtonColors,
  themeInkForeground,
  themeSurfaces,
} from "./themeInk";

const VARIANTS = [
  "light",
  "dark",
  "t3-chat-light",
  "t3-chat-dark",
  "grove-light",
  "grove-dark",
  "ocean-light",
  "ocean-dark",
  "ember-light",
  "ember-dark",
  "iris-light",
  "iris-dark",
] as const;

// Tailwind `-500` accents the project monogram classes resolve to.
const PROJECT_ACCENTS: Readonly<Record<string, string>> = {
  gray: "#6a7282",
  red: "#fb2c36",
  orange: "#ff6900",
  amber: "#fe9a00",
  yellow: "#f0b100",
  lime: "#7ccf00",
  green: "#00c950",
  emerald: "#00bc7d",
  teal: "#00bba7",
  cyan: "#00b8db",
  sky: "#00a6f4",
  blue: "#3080ff",
  indigo: "#615fff",
  violet: "#8e51ff",
  purple: "#ad46ff",
  fuchsia: "#e12afb",
  pink: "#f6339a",
  rose: "#ff2056",
};

const isDark = (variant: string) => variant === "dark" || variant.endsWith("-dark");

describe.each(VARIANTS)("themeInk in %s", (variant) => {
  const theme = readGeneratedMobileThemeVariables(variant);
  const dark = isDark(variant);

  it("keeps every project monogram readable on its tinted badge", () => {
    for (const [name, accent] of Object.entries(PROJECT_ACCENTS)) {
      const ink = monogramInk(accent, theme, dark);
      for (const surface of themeSurfaces(theme, dark)) {
        const wash = flattenThemeColor(themeColorWithAlpha(accent, MONOGRAM_TINT_ALPHA), surface);
        expect(themeColorContrastRatio(ink, wash), `${name} on ${surface}`).toBeGreaterThanOrEqual(
          MIN_INK_CONTRAST,
        );
      }
    }
  });

  it.each([true, false])("keeps solid buttons readable (enabled=%s)", (enabled) => {
    const { background, foreground } = solidButtonColors(theme, dark, enabled);
    expect(themeColorContrastRatio(foreground, background)).toBeGreaterThanOrEqual(
      MIN_INK_CONTRAST,
    );
  });

  it("gives the 404 state readable title, subtitle and badge", () => {
    const ink = themeInkForeground(theme, dark);
    for (const text of [ink.foreground, ink.mutedForeground]) {
      for (const surface of [ink.screen, ink.card]) {
        expect(themeColorContrastRatio(text, surface)).toBeGreaterThanOrEqual(MIN_INK_CONTRAST);
      }
    }
    expect(themeColorContrastRatio(ink.badgeForeground, ink.badge)).toBeGreaterThanOrEqual(
      MIN_INK_CONTRAST,
    );
  });

  it("builds a native sheet palette that reads on its own surface", () => {
    const sheet = nativeSheetColors(theme, dark);
    expect(themeColorContrastRatio(sheet.foreground, sheet.background)).toBeGreaterThanOrEqual(
      MIN_INK_CONTRAST,
    );
    expect(themeColorContrastRatio(sheet.mutedForeground, sheet.background)).toBeGreaterThanOrEqual(
      MIN_INK_CONTRAST,
    );
    expect(
      themeColorContrastRatio(sheet.primaryForeground, sheet.primary),
    ).toBeGreaterThanOrEqual(MIN_INK_CONTRAST);
  });
});

describe("clerk-theme.json", () => {
  const clerk = JSON.parse(
    NodeFS.readFileSync(new URL("../../clerk-theme.json", import.meta.url), "utf8"),
  ) as {
    colors: Record<string, string>;
    darkColors: Record<string, string>;
  };

  it.each([
    ["light", "colors", false],
    ["dark", "darkColors", true],
  ] as const)("follows the default %s theme and stays legible", (variant, key, dark) => {
    const expected = nativeSheetColors(readGeneratedMobileThemeVariables(variant), dark);
    const palette = clerk[key];
    expect(palette.background).toBe(expected.background);
    expect(palette.foreground).toBe(expected.foreground);
    expect(palette.primary).toBe(expected.primary);
    expect(palette.primaryForeground).toBe(expected.primaryForeground);
    expect(palette.mutedForeground).toBe(expected.mutedForeground);
    expect(
      themeColorContrastRatio(palette.primaryForeground!, palette.primary!),
    ).toBeGreaterThanOrEqual(MIN_INK_CONTRAST);
    expect(themeColorContrastRatio(palette.foreground!, palette.background!)).toBeGreaterThanOrEqual(
      MIN_INK_CONTRAST,
    );
  });
});
