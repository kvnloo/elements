import { describe, expect, it } from "vite-plus/test";

import {
  createMobileThemePairPatch,
  DEFAULT_MOBILE_THEME_ID,
  isMobilePaletteThemeId,
  resolveMobileThemeIds,
} from "../../lib/mobileTheme";
import { contrast, parse, type Rgb } from "./themeContrastAudit";
import { isDegenerateSeed } from "./pywalPipeline";
import {
  argbSeed,
  createRefreshGate,
  createWallpaperPaletteTracker,
  generateWallpaperPalettes,
  hexToHsl,
  isNeutralSeed,
  selectWallpaperPalette,
  sourceFromDesktopColorsJson,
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

describe("selectWallpaperPalette provenance (E-3)", () => {
  it("only reports real sources: manual-image, android-wallpaper, system-accent, fallback", () => {
    const at = 1_000;
    const all = {
      androidWallpaper: { seed: SKY, acquiredAt: at },
      manualImage: { seed: "#00ff88", acquiredAt: at },
      systemAccent: { seed: "#ff0000", acquiredAt: at },
      now: at,
    };
    expect(selectWallpaperPalette(all)).toMatchObject({
      source: "manual-image",
      intent: "manual-image",
    });
    expect(selectWallpaperPalette({ ...all, manualImage: null })).toMatchObject({
      source: "android-wallpaper",
      intent: "follow-wallpaper",
      stale: false,
    });
    expect(selectWallpaperPalette({ systemAccent: all.systemAccent, now: at }).source).toBe(
      "system-accent",
    );
    expect(selectWallpaperPalette({ now: at })).toMatchObject({
      source: "fallback",
      rawSeed: null,
      stale: false,
    });
    for (const source of ["manual-image", "android-wallpaper", "system-accent", "fallback"] as const) {
      expect(wallpaperSourceLabel(source)).not.toMatch(/scene|cache|frame/i);
    }
    expect(wallpaperSourceLabel("manual-image")).not.toMatch(/auto|system/i);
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

  it("flags Android metadata as stale under a live wallpaper instead of sounding authoritative", () => {
    const record = createWallpaperPaletteTracker(0).androidColors(livePeek("#f4a6c8"), 1);
    expect(record).toMatchObject({ source: "android-wallpaper", stale: true });
    expect(record.provenance).toMatch(/^active=android-wallpaper \(stale\); live=true/);
    expect(wallpaperSourceLabel(record.source, record.stale)).toMatch(/stale/);
  });

  it("tags native events honestly and normalises the legacy frame tag to manual-image", () => {
    const tracker = createWallpaperPaletteTracker(0);
    expect(tracker.current().source).toBe("fallback");

    const picked = tracker.savedColors(payload("image_quantize", "#00ff88"), 10);
    expect(picked).toMatchObject({ source: "manual-image", rawSeed: "#00ff88" });
    expect(sourceFromDesktopColorsJson(payload("frame", "#00ff88"))).toBe("manual-image");
    expect(sourceFromDesktopColorsJson(payload("wallpaper_manager", SKY))).toBe(
      "android-wallpaper",
    );
    expect(sourceFromDesktopColorsJson(payload("scene-cache", SKY))).toBeNull();

    const untagged = createWallpaperPaletteTracker(0).savedColors(
      JSON.stringify({ primary: SKY, surface: "#101417" }),
      5,
    );
    expect(untagged).toMatchObject({ source: "fallback", intent: "desktop" });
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

function livePeek(seed: string | null, status = seed ? "ok" : "degenerate", live = true) {
  return JSON.stringify({
    ...(seed ? { seed: seed.slice(1), primary: seed, source: "wallpaper_manager" } : {}),
    isLiveWallpaper: live,
    wallpaperComponent: live ? WALLPAPER_ENGINE : null,
    wallpaperStatus: status,
    wallpaperRaw: seed ? [seed.slice(1).toLowerCase()] : ["000000"],
  });
}

describe("manual image precedence (E-2)", () => {
  it("keeps a picked image over a static wallpaper", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#6fb3e8"), 1);
    const record = tracker.androidColors(livePeek("#f4a6c8", "ok", false), 2);
    expect(record).toMatchObject({ source: "manual-image", rawSeed: "#6fb3e8" });
  });

  it("keeps a picked image over a live wallpaper", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    const record = tracker.androidColors(livePeek(SKY), 2);
    expect(record.source).toBe("manual-image");
    expect(record.provenance).toBe(
      `active=manual-image; live=true; component=${WALLPAPER_ENGINE}; wallpaperManager=ok[4799eb]`,
    );
  });

  it("is never overwritten by any sequence of wallpaper events", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    const events = [livePeek(SKY), null, livePeek(null), livePeek("#e0b050", "ok", false), "{bad"];
    events.forEach((json, index) => {
      expect(tracker.androidColors(json, 2 + index)).toMatchObject({
        source: "manual-image",
        rawSeed: "#00ff88",
      });
    });
  });

  it("ends only when the user replaces or clears it", () => {
    const replaced = createWallpaperPaletteTracker(0);
    replaced.savedColors(payload("image_quantize", "#00ff88"), 1);
    replaced.androidColors(livePeek(SKY, "ok", false), 2);
    expect(replaced.savedColors(payload("wallpaper_manager", "#e0b050"), 3)).toMatchObject({
      source: "android-wallpaper",
      intent: "desktop",
      rawSeed: "#e0b050",
    });

    const cleared = createWallpaperPaletteTracker(0);
    cleared.savedColors(payload("image_quantize", "#00ff88"), 1);
    cleared.androidColors(livePeek(SKY, "ok", false), 2);
    expect(cleared.clearManualImage(3)).toMatchObject({
      source: "android-wallpaper",
      intent: "follow-wallpaper",
    });
  });
});

describe("stale state (E-8)", () => {
  it("clears diagnostics on a null event instead of keeping the old ones", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.androidColors(livePeek(null), 1);
    const record = tracker.androidColors(null, 2);
    expect(record.provenance).toBe("active=fallback; live=unknown; wallpaperManager=unread");
    expect(record.provenance).not.toContain(WALLPAPER_ENGINE);
  });

  it("clears the Android seed on a null event after a valid one", () => {
    const tracker = createWallpaperPaletteTracker(0);
    expect(tracker.androidColors(livePeek(SKY, "ok", false), 1).source).toBe("android-wallpaper");
    expect(tracker.androidColors(null, 2)).toMatchObject({ source: "fallback", rawSeed: null });
  });

  it("drops a stale picked image when a dotfiles push replaces the Desktop slot", () => {
    const tracker = createWallpaperPaletteTracker(0);
    tracker.savedColors(payload("image_quantize", "#00ff88"), 1);
    tracker.androidColors(livePeek(SKY), 2);
    const record = tracker.savedColors(JSON.stringify({ primary: "#c8be72" }), 3);
    expect(record).toMatchObject({ source: "android-wallpaper", stale: true, intent: "desktop" });
    expect(tracker.savedColors(null, 4).intent).toBe("follow-wallpaper");
  });

  it("records the black WallpaperColors return when nothing else carries colour", () => {
    const record = createWallpaperPaletteTracker(0).androidColors(livePeek(null), 1);
    expect(record.source).toBe("fallback");
    expect(record.provenance).toBe(
      `active=fallback; live=true; component=${WALLPAPER_ENGINE}; wallpaperManager=degenerate[000000]`,
    );
  });

  it("marks provenance unread before the first native peek", () => {
    expect(createWallpaperPaletteTracker(0).current().provenance).toBe(
      "active=fallback; live=unknown; wallpaperManager=unread",
    );
    expect(wallpaperDiagnosticsFromJson(payload("wallpaper_manager", SKY))).toBeNull();
  });
});

describe("dark seeds (E-9)", () => {
  it.each(["#121212", "#1a1a2e", "#0a0a1e"])("%s yields a valid, readable palette", (seed) => {
    const set = generateWallpaperPalettes(seed);
    expect(set).not.toBeNull();
    for (const palette of [set!.light, set!.dark]) {
      const surface = rgb(palette.surface);
      expect(contrast(rgb(palette.onSurface), surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(palette.onSurface), rgb(palette.surfaceVariant!))).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast(rgb(palette.primary), surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(palette.secondary!), surface)).toBeGreaterThanOrEqual(3);
    }
    expect(
      selectWallpaperPalette({ androidWallpaper: { seed, acquiredAt: 1 }, now: 2 }).source,
    ).toBe("android-wallpaper");
  });

  it("judges neutral vs chromatic by chroma, not luminance", () => {
    expect(isNeutralSeed("#121212")).toBe(true);
    expect(isNeutralSeed("#1a1a2e")).toBe(false);
    expect(isNeutralSeed("#0a0a1e")).toBe(false);
    const grey = generateWallpaperPalettes("#121212")!;
    expect(hexToHsl(grey.dark.primary).s).toBeLessThan(0.02);
    const navy = generateWallpaperPalettes("#1a1a2e")!;
    expect(hexToHsl(navy.dark.primary).h).toBeGreaterThan(200);
    expect(hexToHsl(navy.dark.primary).h).toBeLessThan(280);
  });

  it("still rejects colourless black data", () => {
    for (const seed of ["#000000", "#0a0a0a", "#010101"]) {
      expect(isDegenerateSeed(seed)).toBe(true);
      expect(generateWallpaperPalettes(seed)).toBeNull();
    }
    expect(isDegenerateSeed("#121212")).toBe(false);
  });
});

describe("malformed payloads (E-10)", () => {
  it.each([
    "{not json",
    "null",
    "42",
    '"string"',
    "[]",
    JSON.stringify({ seed: 12, primary: null, source: "image_quantize" }),
    JSON.stringify({ seed: "zzzzzz", source: "wallpaper_manager", isLiveWallpaper: "yes" }),
  ])("never throws or invents a source for %s", (json) => {
    const tracker = createWallpaperPaletteTracker(0);
    expect(() => tracker.savedColors(json, 1)).not.toThrow();
    expect(() => tracker.androidColors(json, 2)).not.toThrow();
    expect(tracker.current().source).toBe("fallback");
    expect(wallpaperDiagnosticsFromJson(json)).toBeNull();
  });

  it("ignores non-finite timestamps", () => {
    const tracker = createWallpaperPaletteTracker(0);
    expect(Number.isFinite(tracker.systemAccent(null, Number.NaN).acquiredAt)).toBe(true);
    const picked = tracker.savedColors(payload("image_quantize", "#00ff88"), Number.POSITIVE_INFINITY);
    expect(picked.source).toBe("manual-image");
    expect(Number.isFinite(picked.acquiredAt)).toBe(true);
    const live = tracker.androidColors(livePeek(SKY), Number.NEGATIVE_INFINITY);
    expect(Number.isFinite(live.acquiredAt)).toBe(true);
    expect(Number.isFinite(createWallpaperPaletteTracker(Number.NaN).current().acquiredAt)).toBe(
      true,
    );
    expect(createRefreshGate()(Number.NaN)).toBe(false);
    expect(argbSeed(Number.POSITIVE_INFINITY)).toBeNull();
    expect(argbSeed(Number.NaN)).toBeNull();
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
