import { describe, expect, it } from "vite-plus/test";

import {
  createMobileThemePairPatch,
  DEFAULT_MOBILE_THEME_ID,
  isMobilePaletteThemeId,
  resolveMobileThemeIds,
} from "../../lib/mobileTheme";
import { contrast, parse, type Rgb } from "./themeContrastAudit";
import {
  createRefreshGate,
  createWallpaperPaletteTracker,
  generateWallpaperPalettes,
  hexToHsl,
  selectWallpaperPalette,
  WALLPAPER_REFRESH_MIN_MS,
  wallpaperDiagnosticsFromJson,
  wallpaperSourceLabel,
} from "./wallpaperPalette";

const SKY = "#4799EB";

function rgb(hex: string): Rgb {
  const color = parse(hex)!;
  return [color[0], color[1], color[2]];
}

function expectHexNear(actual: string, expected: string) {
  const [a, b] = [rgb(actual), rgb(expected)];
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(a[channel]! - b[channel]!), `${actual} vs ${expected}`).toBeLessThanOrEqual(1);
  }
}

function payload(source: string, seed: string) {
  return JSON.stringify({ seed: seed.slice(1), primary: seed, surface: "#101417", source });
}

describe("generateWallpaperPalettes", () => {
  it("derives the paired sky palette", () => {
    const set = generateWallpaperPalettes(SKY)!;
    expectHexNear(set.dark.surface, "#111A22");
    expectHexNear(set.dark.surfaceVariant!, "#1B2937");
    expectHexNear(set.dark.primary, "#6CAEEF");
    expectHexNear(set.dark.onSurface, "#F1F5F8");
    expectHexNear(set.light.surface, "#F1F5F8");
    expectHexNear(set.light.surfaceVariant!, "#DDE6EE");
    expectHexNear(set.light.primary, "#125CA5");
    expectHexNear(set.light.onSurface, "#111A22");
  });

  it("meets text and control contrast in both appearances", () => {
    for (const seed of [SKY, "#e0b050", "#c8be72", "#ff0000", "#00ff88"]) {
      const set = generateWallpaperPalettes(seed)!;
      for (const palette of [set.light, set.dark]) {
        const surface = rgb(palette.surface);
        expect(contrast(rgb(palette.onSurface), surface)).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(rgb(palette.onSurface), rgb(palette.surfaceVariant!)),
        ).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb(palette.primary), surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(rgb(palette.secondary!), surface)).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("clamps body and accent saturation", () => {
    const set = generateWallpaperPalettes("#ff0000")!;
    expect(hexToHsl(set.dark.surface).s).toBeLessThanOrEqual(0.35);
    expect(hexToHsl(set.dark.primary).s).toBeLessThanOrEqual(0.81);
    const muted = generateWallpaperPalettes("#8a9aa8")!;
    expect(hexToHsl(muted.dark.primary).s).toBeGreaterThanOrEqual(0.51);
  });

  it("never invents a hue for black, unknown or grey seeds", () => {
    expect(generateWallpaperPalettes("#000000")).toBeNull();
    expect(generateWallpaperPalettes("not-a-color")).toBeNull();
    const grey = generateWallpaperPalettes("#5e5e5e")!;
    for (const color of [grey.dark.surface, grey.dark.primary, grey.light.primary]) {
      expect(hexToHsl(color).s).toBeLessThan(0.02);
    }
    const sky = generateWallpaperPalettes(SKY)!;
    expect(grey.dark.primary).not.toBe(sky.dark.primary);
  });
});

describe("wallpaper theme selection", () => {
  it("leaves explicit t3-chat, desktop and material-you selections untouched", () => {
    for (const themeId of ["t3-chat", "desktop", "material-you"] as const) {
      expect(resolveMobileThemeIds({ lightThemeId: themeId, darkThemeId: themeId })).toEqual({
        light: themeId,
        dark: themeId,
      });
    }
    expect(isMobilePaletteThemeId("t3-chat")).toBe(false);
    expect(resolveMobileThemeIds({})).toEqual({
      light: DEFAULT_MOBILE_THEME_ID,
      dark: DEFAULT_MOBILE_THEME_ID,
    });
    expect(DEFAULT_MOBILE_THEME_ID).toBe("t3-code");
    expect(createMobileThemePairPatch("wallpaper").themeId).toBe("wallpaper");
    expect(isMobilePaletteThemeId("wallpaper")).toBe(true);
  });
});

describe("selectWallpaperPalette provenance", () => {
  it("follows android-wallpaper > scene cache > frame > system accent > fallback", () => {
    const at = 1_000;
    const all = {
      androidWallpaper: { seed: SKY, acquiredAt: at },
      sceneCache: { seed: "#e0b050", sceneId: "scene-7", acquiredAt: at },
      frame: { seed: "#00ff88", acquiredAt: at },
      systemAccent: { seed: "#ff0000", acquiredAt: at },
      now: at,
    };
    expect(selectWallpaperPalette(all).source).toBe("android-wallpaper");
    expect(selectWallpaperPalette({ ...all, androidWallpaper: null })).toMatchObject({
      source: "scene-cache",
      sceneId: "scene-7",
    });
    expect(
      selectWallpaperPalette({ ...all, androidWallpaper: null, sceneCache: null }).source,
    ).toBe("frame");
    expect(selectWallpaperPalette({ systemAccent: all.systemAccent, now: at }).source).toBe(
      "system-accent",
    );
    expect(selectWallpaperPalette({ now: at })).toMatchObject({
      source: "fallback",
      rawSeed: null,
    });
  });

  it("skips black wallpaper seeds and the monochrome One UI accent", () => {
    const record = selectWallpaperPalette({
      androidWallpaper: { seed: "#000000", acquiredAt: 1 },
      systemAccent: { seed: "#5e5e5e", acquiredAt: 1 },
      now: 2,
    });
    expect(record.source).toBe("fallback");
    expect(record.rawSeed).toBeNull();
  });

  it("tags native events honestly as frame or android-wallpaper", () => {
    const tracker = createWallpaperPaletteTracker(0);
    expect(tracker.current().source).toBe("fallback");

    const frame = tracker.savedColors(payload("image_quantize", "#00ff88"), 10);
    expect(frame.source).toBe("frame");
    expect(frame.rawSeed).toBe("#00ff88");
    expect(wallpaperSourceLabel(frame.source)).not.toMatch(/auto|system/i);

    const android = tracker.androidColors(payload("wallpaper_manager", SKY), 20);
    expect(android).toMatchObject({
      source: "android-wallpaper",
      rawSeed: "#4799eb",
      acquiredAt: 20,
    });

    const blackEvent = tracker.androidColors(null, 30);
    expect(blackEvent.source).toBe("frame");

    const saved = tracker.savedColors(payload("wallpaper_manager", "#e0b050"), 40);
    expect(saved.source).toBe("android-wallpaper");

    const untagged = createWallpaperPaletteTracker(0).savedColors(
      JSON.stringify({ primary: SKY, surface: "#101417" }),
      5,
    );
    expect(untagged.source).toBe("fallback");
  });

  it("prefers the extractor's accent swatch when the dominant swatch is grey", () => {
    const tracker = createWallpaperPaletteTracker(0);
    const record = tracker.androidColors(
      JSON.stringify({ seed: "5e5e5e", accentSeed: "4799eb", source: "wallpaper_manager" }),
      1,
    );
    expect(record.rawSeed).toBe("#4799eb");
  });
});

const WALLPAPER_ENGINE = "io.wallpaperengine.weclient/.WEWallpaperService";

function livePeek(seed: string | null, status = seed ? "ok" : "degenerate") {
  return JSON.stringify({
    ...(seed ? { seed: seed.slice(1), primary: seed, source: "wallpaper_manager" } : {}),
    isLiveWallpaper: true,
    wallpaperComponent: WALLPAPER_ENGINE,
    wallpaperStatus: status,
    wallpaperRaw: seed ? [seed.slice(1).toLowerCase()] : ["000000"],
  });
}

describe("live wallpaper precedence", () => {
  it("lets an imported frame beat the stale static seed while Wallpaper Engine runs", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    const record = tracker.androidColors(livePeek(SKY), 2);
    expect(record.source).toBe("frame");
    expect(record.rawSeed).toBe("#00ff88");
    expect(wallpaperSourceLabel(record.source)).not.toMatch(/auto|system/i);
    expect(record.provenance).toBe(
      `active=frame; live=true; component=${WALLPAPER_ENGINE}; wallpaperManager=ok[4799eb]`,
    );
  });

  it("lets a scene-matched palette beat the static seed too", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.sceneColors("scene-7", "#e0b050", 1);
    expect(tracker.androidColors(livePeek(SKY), 2)).toMatchObject({
      source: "scene-cache",
      sceneId: "scene-7",
    });
  });

  it("keeps the static seed first for a static wallpaper", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    const record = tracker.androidColors(
      JSON.stringify({
        seed: "4799eb",
        source: "wallpaper_manager",
        isLiveWallpaper: false,
        wallpaperComponent: null,
        wallpaperStatus: "ok",
        wallpaperRaw: ["4799eb"],
      }),
      2,
    );
    expect(record.source).toBe("android-wallpaper");
    expect(record.provenance).toContain("live=false; component=none");
  });

  it("records the black WallpaperColors return when nothing else carries colour", () => {
    const record = createWallpaperPaletteTracker(0).androidColors(livePeek(null), 1);
    expect(record.source).toBe("fallback");
    expect(record.provenance).toBe(
      `active=fallback; live=true; component=${WALLPAPER_ENGINE}; wallpaperManager=degenerate[000000]`,
    );
  });

  it("keeps the last diagnostics when an older payload carries none", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    tracker.androidColors(livePeek(null), 2);
    expect(tracker.androidColors(null, 3).provenance).toContain("live=true");
    expect(wallpaperDiagnosticsFromJson(payload("wallpaper_manager", SKY))).toBeNull();
    expect(wallpaperDiagnosticsFromJson("not json")).toBeNull();
  });

  it("marks provenance unread before the first native peek", () => {
    expect(createWallpaperPaletteTracker(0).current().provenance).toBe(
      "active=fallback; live=unknown; wallpaperManager=unread",
    );
  });
});

describe("createRefreshGate", () => {
  it("lets at most one refresh through per window unless forced", () => {
    const gate = createRefreshGate();
    expect(gate(0)).toBe(true);
    expect(gate(1_000)).toBe(false);
    expect(gate(WALLPAPER_REFRESH_MIN_MS - 1)).toBe(false);
    expect(gate(WALLPAPER_REFRESH_MIN_MS)).toBe(true);
    expect(gate(WALLPAPER_REFRESH_MIN_MS + 1, true)).toBe(true);
  });
});
