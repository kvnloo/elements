import { describe, expect, it } from "vite-plus/test";

import {
  MOBILE_THEME_IDS,
  flattenThemeColor,
  type MobileThemeAppearance,
} from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";
import {
  applyWindowGlass,
  resolveWindowGlassPlan,
  windowGlassRootColor,
} from "../glass/windowGlass";
import {
  SHARE_CARD_CORNER_RADIUS_DP,
  SHARE_CARD_INNER_PADDING_DP,
  SHARE_CARD_PADDING_DP,
  buildThemedShareCardSpec,
  toNativeHex,
  type ShareCardAppearance,
} from "./themedShareCard";

const HEX = /^#(?:[\da-f]{6}|[\da-f]{8})$/u;
const OPAQUE_HEX = /^#[\da-f]{6}$/u;
const PHOTO = "file:///data/user/0/app/files/backdrop-photo.img";

function luminance(hex: string) {
  const c = hex
    .slice(1, 7)
    .match(/.{2}/g)!
    .map((h) => Number.parseInt(h, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The theme and appearance the provider would hand the card for these settings. */
function liveTheme(
  id: (typeof MOBILE_THEME_IDS)[number],
  mode: MobileThemeAppearance,
  glass: boolean,
) {
  const base = getMobileThemeRuntimeVariables(id, mode, "android");
  const plan = glass ? resolveWindowGlassPlan("frosted", true, 0.5, 0.6) : null;
  const variables = applyWindowGlass(base, plan);
  const rootColor = windowGlassRootColor(base, plan);
  return { base, variables, glass: plan && rootColor ? { rootColor, blurDp: plan.blurDp } : null };
}

const CASES = MOBILE_THEME_IDS.flatMap((id) =>
  (["dark", "light"] as const).flatMap((mode) =>
    [true, false].flatMap((glass) =>
      [true, false].map((photo) => [id, mode, glass, photo] as const),
    ),
  ),
);

// Not a color, so a test that hit the fallback by mistake would fail loudly.
const NO_HEX = "no-hex";

describe("buildThemedShareCardSpec", () => {
  it.each(CASES)(
    "%s %s glass=%s photo=%s gives a native, watermark-free card",
    (id, mode, glassOn, photoOn) => {
      const { base, variables, glass } = liveTheme(id, mode, glassOn);
      const appearance: ShareCardAppearance = {
        dark: mode === "dark",
        glass,
        backdropPhotoUri: photoOn ? PHOTO : null,
      };
      const spec = buildThemedShareCardSpec(appearance, variables);

      expect(Object.keys(spec).sort()).toEqual(
        [
          "backdropPhotoUri",
          "backdropTintColor",
          "blurDp",
          "cardBorderColor",
          "cardPaddingDp",
          "cardSurfaceColor",
          "cornerRadiusDp",
          "fallbackBackgroundColor",
          "paddingDp",
        ].sort(),
      );
      expect(spec.fallbackBackgroundColor).toMatch(OPAQUE_HEX);
      expect(spec.cardSurfaceColor).toMatch(HEX);
      expect(spec.cardBorderColor).toMatch(HEX);
      expect(spec.paddingDp).toBe(SHARE_CARD_PADDING_DP);
      expect(spec.cardPaddingDp).toBe(SHARE_CARD_INNER_PADDING_DP);
      expect(spec.cornerRadiusDp).toBe(SHARE_CARD_CORNER_RADIUS_DP);

      const screen = toNativeHex(base["--color-screen"], NO_HEX);
      if (glassOn && photoOn) {
        // The photo, blurred like the backdrop, under the glass tint.
        expect(spec.backdropPhotoUri).toBe(PHOTO);
        expect(spec.blurDp).toBe(glass!.blurDp);
        expect(spec.backdropTintColor).toBe(toNativeHex(glass!.rootColor, NO_HEX));
        expect(spec.fallbackBackgroundColor).toBe(screen);
      } else {
        expect(spec.backdropPhotoUri).toBeNull();
        expect(spec.backdropTintColor).toBeNull();
        expect(spec.blurDp).toBe(0);
        expect(spec.cardSurfaceColor).toMatch(OPAQUE_HEX);
        expect(spec.fallbackBackgroundColor).toBe(
          glassOn
            ? toNativeHex(flattenThemeColor(toNativeHex(glass!.rootColor, NO_HEX), screen), NO_HEX)
            : screen,
        );
      }

      if (mode === "light") {
        const surface = toNativeHex(
          flattenThemeColor(spec.cardSurfaceColor, spec.fallbackBackgroundColor),
          NO_HEX,
        );
        const edge = toNativeHex(
          flattenThemeColor(spec.cardBorderColor, spec.fallbackBackgroundColor),
          NO_HEX,
        );
        expect(contrast(edge, spec.fallbackBackgroundColor)).toBeGreaterThanOrEqual(1.48);
        expect(contrast(edge, surface)).toBeGreaterThanOrEqual(1.48);
      }
    },
  );

  it("ignores the photo while glass is off, since the window does not show it", () => {
    const { variables } = liveTheme(MOBILE_THEME_IDS[0], "dark", false);
    const spec = buildThemedShareCardSpec(
      { dark: true, glass: null, backdropPhotoUri: PHOTO },
      variables,
    );
    expect(spec.backdropPhotoUri).toBeNull();
    expect(spec.blurDp).toBe(0);
  });

  it("is pure: the same inputs give the same card", () => {
    const { variables, glass } = liveTheme(MOBILE_THEME_IDS[0], "light", true);
    const appearance = { dark: false, glass, backdropPhotoUri: PHOTO };
    expect(buildThemedShareCardSpec(appearance, variables)).toEqual(
      buildThemedShareCardSpec(appearance, variables),
    );
  });
});

describe("toNativeHex", () => {
  it.each([
    ["#ABCDEF", "#abcdef"],
    ["#abcdefff", "#abcdef"],
    ["#abcdef80", "#abcdef80"],
    ["#abc", "#aabbcc"],
    ["rgba(255, 0, 0, 0.5)", "#ff000080"],
    ["rgb(0, 128, 255)", "#0080ff"],
    ["oklch(0 0 0)", "#000000"],
  ])("%s -> %s", (input, output) => {
    expect(toNativeHex(input, NO_HEX)).toBe(output);
  });

  it("falls back for colors native code cannot read", () => {
    expect(toNativeHex("transparent", "#123456")).toBe("#123456");
  });
});
