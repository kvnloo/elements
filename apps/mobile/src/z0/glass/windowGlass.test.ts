import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import defaultThemeVariables from "../../../generated-uniwind-default-theme-variables.json";
import { MOBILE_THEME_IDS, type MobileThemeVariables } from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";
import {
  applyElementsBrandAccent,
  normalizeWindowGlassBlurStrength,
  parseWindowGlassMode,
  resolveReadableTheme,
  DEFAULT_WINDOW_GLASS_INTENSITY,
  ELEMENTAL_MATERIALS,
  WINDOW_GLASS_LABELS,
  WINDOW_GLASS_MODES,
  applyWindowGlass,
  colorWithAlphaHex,
  combinedGlassAlpha,
  localScrimAlpha,
  normalizeElementalMaterial,
  normalizeWindowGlassIntensity,
  normalizeWindowGlassMode,
  readableWindowGlassPlan,
  resolveWindowGlassPlan,
  windowGlassLabel,
  windowGlassRootColor,
  WINDOW_GLASS_BODY_ALPHA,
  CLEAR_TINT_MAX,
} from "./windowGlass";
import { minimumTextContrast } from "./themeContrastAudit";
import { PYWAL_PRESETS, desktopColorsToPalettes, parseDesktopColors } from "./desktopColors";

const dark = (defaultThemeVariables as Record<string, MobileThemeVariables>).dark!;

describe("resolveWindowGlassPlan", () => {
  it("is off unless asked for", () => {
    expect(resolveWindowGlassPlan("off", true)).toBeNull();
    expect(normalizeWindowGlassMode(undefined)).toBe("off");
    expect(normalizeWindowGlassMode("liquid")).toBe("off");
  });

  it("blurs only when the device allows it, and deepens the tint otherwise", () => {
    const blurred = resolveWindowGlassPlan("frosted", true)!;
    const unblurred = resolveWindowGlassPlan("frosted", false)!;
    expect(blurred.blurDp).toBeGreaterThan(0);
    expect(unblurred.blurDp).toBe(0);
    expect(unblurred.tint).toBeGreaterThan(blurred.tint);
  });

  it("supports milk, smoke, and prism presets with intensity normalization", () => {
    expect(WINDOW_GLASS_MODES).toEqual(["off", "clear", "frosted", "milk", "smoke", "prism"]);
    for (const mode of ["milk", "smoke", "prism"] as const) {
      expect(normalizeWindowGlassMode(mode)).toBe(mode);
      const light = resolveWindowGlassPlan(mode, false, 0.25)!;
      const deep = resolveWindowGlassPlan(mode, false, 0.95)!;
      expect(deep.tint).toBeGreaterThan(light.tint);
      expect(resolveWindowGlassPlan(mode, true)!.blurDp).toBeGreaterThan(0);
    }
    expect(normalizeWindowGlassIntensity(undefined)).toBe(DEFAULT_WINDOW_GLASS_INTENSITY);
    expect(normalizeWindowGlassIntensity(0)).toBe(0.15);
    expect(normalizeWindowGlassIntensity(5)).toBe(1);
    expect(ELEMENTAL_MATERIALS).toEqual([
      "none",
      "water",
      "quartz",
      "slate",
      "basalt",
      "limestone",
    ]);
    for (const material of ELEMENTAL_MATERIALS) {
      expect(normalizeElementalMaterial(material)).toBe(material);
    }
    expect(normalizeElementalMaterial("obsidian")).toBe("none");
  });

  it("holds the body at the preset alpha and reads through a local scrim", () => {
    const light = (defaultThemeVariables as Record<string, MobileThemeVariables>).light!;
    for (const [variables, appearance] of [
      [dark, "dark"],
      [light, "light"],
    ] as const) {
      for (const mode of ["clear", "prism", "frosted"] as const) {
        for (const blur of [false, true]) {
          const asked = resolveWindowGlassPlan(mode, blur)!;
          const readable = readableWindowGlassPlan(variables, asked)!;
          expect(readable.tint).toBe(WINDOW_GLASS_BODY_ALPHA[mode][appearance]);
          if (mode === "clear") {
            expect(readable.tint).toBeLessThanOrEqual(CLEAR_TINT_MAX);
            expect(readable.pane).toBe(0);
          } else {
            expect(readable.tint).toBeGreaterThanOrEqual(0.2);
            expect(readable.tint).toBeLessThanOrEqual(0.58);
            expect(readable.pane).toBeGreaterThanOrEqual(asked.pane);
          }
          const theme = resolveReadableTheme(variables, asked);
          const ratio = minimumTextContrast(
            theme.variables,
            ["--color-foreground", "--color-header-foreground"],
            theme.auditOptions,
          );
          expect(ratio).toBeGreaterThanOrEqual(4.5);
          expect(combinedGlassAlpha(readable.tint, readable.plate ?? readable.pane)).toBeGreaterThan(
            readable.tint,
          );
        }
      }
    }
  });

  it("solves the local scrim from the required coverage", () => {
    expect(localScrimAlpha(0.72, 0.2)).toBeCloseTo(0.65, 2);
    expect(localScrimAlpha(0.8, 0.58)).toBeCloseTo(0.5238, 3);
    expect(localScrimAlpha(0.3, 0.42)).toBe(0);
    for (const body of [0.2, 0.3, 0.42, 0.46, 0.58]) {
      expect(combinedGlassAlpha(body, localScrimAlpha(0.8, body))).toBeCloseTo(0.8, 6);
    }
  });

  it("ensures all 6 glass presets satisfy WCAG AA contrast across light and dark themes", () => {
    const light = (defaultThemeVariables as Record<string, MobileThemeVariables>).light!;
    for (const variables of [light, dark]) {
      for (const mode of WINDOW_GLASS_MODES) {
        const plan = resolveWindowGlassPlan(mode, true);
        const readable = readableWindowGlassPlan(variables, plan);
        expect(applyWindowGlass(variables, readable)["--color-foreground"]).toBe(
          variables["--color-foreground"],
        );
      }
    }
  });

  it("ships valid curated Pywal presets", () => {
    expect(PYWAL_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const preset of PYWAL_PRESETS) {
      const parsed = parseDesktopColors(preset.colors);
      expect(parsed, preset.id).not.toBeNull();
      expect(desktopColorsToPalettes(parsed), preset.id).not.toBeNull();
    }
  });
});

describe("applyWindowGlass", () => {
  it("leaves the theme untouched when off", () => {
    expect(applyWindowGlass(dark, null)).toBe(dark);
  });

  it("clears the Settings palette for either glass mode without mutating solid colors", () => {
    for (const variables of Object.values(defaultThemeVariables) as MobileThemeVariables[]) {
      const originalSheet = variables["--color-sheet-solid"];
      for (const mode of ["clear", "frosted"] as const) {
        const glass = applyWindowGlass(variables, resolveWindowGlassPlan(mode, false));
        expect(glass["--color-sheet-solid"]).toMatch(/^#[\da-f]{6}00$/i);
        expect(variables["--color-sheet-solid"]).toBe(originalSheet);
        expect(applyWindowGlass(variables, resolveWindowGlassPlan("off", false))).toBe(variables);
      }
    }
  });

  it("clears stacked full-screen backgrounds and paints the tint once at the root", () => {
    const plan = { tint: 0.5, pane: 0.25, blurDp: 0 };
    const glass = applyWindowGlass(dark, plan);
    const alpha = (color: string) => Number.parseInt(color.slice(7, 9), 16) / 255;
    expect(alpha(glass["--color-screen"])).toBe(0);
    expect(alpha(glass["--color-header"])).toBeCloseTo(0.25, 2);
    expect(alpha(glass["--color-sheet"])).toBe(0);
    // ScreenContent uses this background for Android Settings pages.
    expect(alpha(glass["--color-sheet-solid"])).toBe(0);
    expect(alpha(glass["--color-thread-canvas"])).toBeCloseTo(0.25, 2);
    expect(alpha(glass["--color-card"])).toBeCloseTo(0.25, 2);
    // Plane C overlay surface stays opaque so Compose menus and bottom sheets never bleed text.
    expect(alpha(glass["--color-card-alt"])).toBe(1);
    expect(windowGlassRootColor(dark, plan)).toBe("#0a0a0a80");
    expect(windowGlassRootColor(dark, null)).toBeUndefined();
    // Text keeps its theme color.
    expect(glass["--color-foreground"]).toBe(dark["--color-foreground"]);
  });

  it("round-trips canonical glass UI labels and legacy enum aliases", () => {
    for (const mode of WINDOW_GLASS_MODES) {
      expect(parseWindowGlassMode(mode)).toBe(mode);
      expect(parseWindowGlassMode(windowGlassLabel(mode))).toBe(mode);
      expect(parseWindowGlassMode(WINDOW_GLASS_LABELS[mode].toLowerCase())).toBe(mode);
    }
    expect(parseWindowGlassMode("Blurry")).toBe("milk");
    expect(parseWindowGlassMode("Liquid")).toBe("prism");
    expect(parseWindowGlassMode("Frost")).toBe("frosted");
    expect(parseWindowGlassMode("Solid")).toBe("off");
    expect(parseWindowGlassMode("unknown-glass")).toBeNull();
  });

  it("applies brand gold accent for elements theme with readable contrast", () => {
    const brandedDark = applyElementsBrandAccent(dark, "dark");
    expect(brandedDark["--color-primary"]).toBe("#d7b986");
    expect(brandedDark["--color-primary-foreground"]).toBe("#111111");
    const light = (defaultThemeVariables as Record<string, MobileThemeVariables>).light!;
    const brandedLight = applyElementsBrandAccent(light, "light");
    expect(brandedLight["--color-primary"]).toBe("#7c5d1e");
    expect(brandedLight["--color-primary-foreground"]).toBe("#ffffff");
  });
});

describe("colorWithAlphaHex", () => {
  it("emits #RRGGBBAA from hex, rgba and oklch inputs", () => {
    expect(colorWithAlphaHex("#181f23", 1)).toBe("#181f23ff");
    expect(colorWithAlphaHex("#181f23cc", 0.5)).toBe("#181f2380");
    expect(colorWithAlphaHex("rgba(10, 10, 10, 0.97)", 0.5)).toBe("#0a0a0a80");
    expect(colorWithAlphaHex("oklch(0.2 0 0)", 0.5)).toMatch(/^#[\da-f]{6}80$/);
  });
});

describe("resolved theme variables", () => {
  it("never contain rgba() strings, which Uniwind ScopedVariables drop", () => {
    for (const themeId of MOBILE_THEME_IDS) {
      for (const appearance of ["light", "dark"] as const) {
        for (const platform of ["android", "ios"]) {
          const base = getMobileThemeRuntimeVariables(themeId, appearance, platform);
          for (const mode of WINDOW_GLASS_MODES) {
            for (const blurSupported of [true, false]) {
              const { variables, glassRootColor } = resolveReadableTheme(
                base,
                resolveWindowGlassPlan(mode, blurSupported),
              );
              const offenders = Object.entries(variables).filter(([, value]) =>
                value.includes("rgba("),
              );
              expect(
                offenders,
                `${themeId}/${appearance}/${platform}/${mode}/blur=${blurSupported}`,
              ).toEqual([]);
              expect(glassRootColor ?? "").not.toContain("rgba(");
              expect(variables["--color-card-alt"].toLowerCase()).toMatch(/^#[0-9a-f]{6}(ff)?$/);
            }
          }
        }
      }
    }
  });
});

describe("T3WindowGlassModule.kt decor guard", () => {
  const source = NodeFS.readFileSync(
    new URL(
      "../../../modules/z0-window-glass/android/src/main/java/expo/modules/z0windowglass/T3WindowGlassModule.kt",
      import.meta.url,
    ),
    "utf8",
  );
  const body = (name: string) => {
    const start = source.indexOf(`fun ${name}(`);
    const end = source.indexOf("\n  @JvmStatic", start + 1);
    return source.slice(start, end === -1 ? undefined : end);
  };

  it("configureWindow never installs the decor before super.onCreate()", () => {
    const configure = body("configureWindow");
    expect(configure).not.toContain("window.decorView");
    expect(configure).toContain("window.peekDecorView() ?: return");
    expect(configure.indexOf("peekDecorView")).toBeLessThan(configure.indexOf("applyBlur("));
  });

  it("applyBlur bails before touching window.attributes when the decor is missing", () => {
    const apply = body("applyBlur");
    const guard = apply.indexOf("window.peekDecorView() == null) return");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(apply.indexOf("window.attributes"));
    expect(apply).toContain("FLAG_BLUR_BEHIND");
    expect(apply).toContain("setBackgroundBlurRadius(px)");
    expect(apply).toContain("SamsungWindowBlur.apply");
    expect(source).toContain("SemBlurInfo");
    expect(source).toContain("semSetBlurInfo");
  });
});

describe("blur strength", () => {
  it("normalizes to 5% steps and defaults to 0.6", () => {
    expect(normalizeWindowGlassBlurStrength(undefined)).toBe(0.6);
    expect(normalizeWindowGlassBlurStrength(0.62)).toBe(0.6);
    expect(normalizeWindowGlassBlurStrength(7)).toBe(1);
  });

  it("drives blurDp when the OS can blur, independent of depth", () => {
    expect(resolveWindowGlassPlan("frosted", true, 0.35, 1)?.blurDp).toBe(64);
    expect(resolveWindowGlassPlan("frosted", true, 0.9, 1)?.blurDp).toBe(64);
    expect(resolveWindowGlassPlan("frosted", true, 0.65, 0)?.blurDp).toBe(0);
  });

  it("thickens the scrim with strength when the OS blocks blur", () => {
    const low = resolveWindowGlassPlan("frosted", false, 0.65, 0)!;
    const high = resolveWindowGlassPlan("frosted", false, 0.65, 1)!;
    expect(low.blurDp).toBe(0);
    expect(high.tint).toBeGreaterThan(low.tint + 0.1);
  });
});
