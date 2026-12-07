import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { materialYouPaletteToMobileThemeVariables } from "../../lib/materialYouTheme";
import {
  getMobileThemeVariables,
  isDarkThemeColor,
  themeColorContrastRatio,
} from "../../lib/mobileTheme";
import { desktopColorsToPalette } from "../glass/desktopColors";
import { resolveReadableTheme, resolveWindowGlassPlan } from "../glass/windowGlass";
import {
  ELEMENTS_BRIDGE_CALL_METHOD,
  ELEMENTS_BRIDGE_GET_STATE_METHOD,
  ELEMENTS_BRIDGE_INJECTED_SCRIPT,
  ELEMENTS_BRIDGE_PIN_METHOD,
  ELEMENTS_BRIDGE_RESIZE_METHOD,
  ELEMENTS_BRIDGE_UNPIN_METHOD,
  handleElementsBridgeRequest,
  readElementsBridgeRequest,
} from "./elementsBridge";
import {
  clearEphemeralPalette,
  ephemeralPaletteStore,
  parseEphemeralPalette,
} from "./ephemeralPalette";
import {
  dismissEphemeralSurface,
  ephemeralSurfaceStore,
  resolveEphemeralOverlayColors,
} from "./ephemeralSurface";
import { environmentThemeToEphemeralPalette } from "./serverThemeSync";
import { registerZ0ActionEnv, type Z0ActionEnv } from "./z0Action";

const calls: unknown[][] = [];
let persistedCount = 0;

const env: Z0ActionEnv = {
  setThemeMode: (mode) => calls.push(["theme", mode]),
  setThemeId: (themeId) => calls.push(["palette", themeId]),
  setWindowGlass: (mode) => calls.push(["glass", mode]),
  setBlurStrength: (strength) => calls.push(["blur", strength]),
  setWindowGlassMaterial: (material) => calls.push(["material", material]),
  setWindowGlassIntensity: (intensity) => calls.push(["intensity", intensity]),
  setBaseFontSize: (size) => calls.push(["fontSize", size]),
  setFontId: (fontId) => calls.push(["fontId", fontId]),
  setMonoFontId: (monoFontId) => calls.push(["monoFontId", monoFontId]),
  setCodeFontSize: (size) => calls.push(["codeSize", size]),
  setTerminalFontSize: (size) => calls.push(["terminalSize", size]),
  persistEphemeralPalette: () => {
    persistedCount += 1;
    clearEphemeralPalette();
    return true;
  },
  patchPreferences: (patch) => calls.push(["patch", patch]),
  getStateSnapshot: () => ({
    themeMode: "dark",
    themeId: "t3-code",
    themeAppearance: ephemeralPaletteStore.get()?.appearance ?? "dark",
    ephemeralPalette: ephemeralPaletteStore.get(),
    windowGlass: "milk",
    windowGlassMaterial: "quartz",
    windowGlassIntensity: 0.7,
    windowGlassBlurStrength: 0.6,
    fontId: "dm-sans",
    monoFontId: "meslo",
    baseFontSize: 16,
    codeFontSize: 13,
    terminalFontSize: null,
    settings: { codeWordBreak: true, followUpBehavior: "steer" },
  }),
  navigate: (href) => calls.push(["go", href]),
};

let unregister = () => {};

beforeEach(() => {
  calls.length = 0;
  persistedCount = 0;
  clearEphemeralPalette();
  dismissEphemeralSurface();
  unregister = registerZ0ActionEnv(env);
});

afterEach(() => {
  unregister();
  clearEphemeralPalette();
  dismissEphemeralSurface();
});

describe("window.elements ephemeral bridge", () => {
  it("injects the window.elements API script cleanly", () => {
    expect(ELEMENTS_BRIDGE_INJECTED_SCRIPT).toContain('Object.defineProperty(window, "elements"');
    expect(ELEMENTS_BRIDGE_INJECTED_SCRIPT).toContain("applyPalette");
    expect(ELEMENTS_BRIDGE_INJECTED_SCRIPT).toContain("getState");
    expect(ELEMENTS_BRIDGE_INJECTED_SCRIPT).toContain("pin:");
  });

  it("cycles 100 Omarchy-style palettes through elements/call and keeps or restores cleanly", () => {
    for (let i = 0; i < 100; i += 1) {
      const isLight = i % 5 === 0;
      const r = (isLight ? 232 + (i % 20) : 14 + ((i * 7) % 32)).toString(16).padStart(2, "0");
      const g = (isLight ? 230 + (i % 18) : 16 + ((i * 11) % 32)).toString(16).padStart(2, "0");
      const b = (isLight ? 226 + (i % 22) : 22 + ((i * 13) % 36)).toString(16).padStart(2, "0");
      const ar = (80 + ((i * 29) % 160)).toString(16).padStart(2, "0");
      const ag = (90 + ((i * 43) % 150)).toString(16).padStart(2, "0");
      const ab = (70 + ((i * 53) % 160)).toString(16).padStart(2, "0");

      const req = readElementsBridgeRequest({
        jsonrpc: "2.0",
        id: `el-${i}`,
        method: ELEMENTS_BRIDGE_CALL_METHOD,
        params: {
          action: "apply_palette",
          args: {
            slug: `omarchy-${i + 1}`,
            name: `Omarchy Theme ${i + 1}`,
            ground: `#${r}${g}${b}`,
            ink: isLight ? "#181a1f" : "#ece6da",
            accent: `#${ar}${ag}${ab}`,
            lift: isLight ? "#ffffff" : "#22262e",
            mute: isLight ? "#cfd4dc" : "#3a404c",
          },
        },
      });
      expect(req).not.toBeNull();
      const res = handleElementsBridgeRequest(req!);
      expect(res.result).toMatchObject({ ok: true, say: `Previewing Omarchy Theme ${i + 1}.` });
      expect(ephemeralPaletteStore.get()?.appearance).toBe(isLight ? "light" : "dark");
    }

    // Read live state back through the bridge
    const stateReq = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "st-1",
      method: ELEMENTS_BRIDGE_GET_STATE_METHOD,
      params: {},
    });
    const stateRes = handleElementsBridgeRequest(stateReq!);
    expect(stateRes.result).toMatchObject({
      ephemeralPalette: { name: "Omarchy Theme 100" },
      windowGlass: "milk",
      baseFontSize: 16,
    });

    // Save the chosen theme permanently
    const saveReq = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "save-1",
      method: ELEMENTS_BRIDGE_CALL_METHOD,
      params: { action: "save_palette", args: {} },
    });
    const saveRes = handleElementsBridgeRequest(saveReq!);
    expect(saveRes.result).toMatchObject({ ok: true, say: "Saved Omarchy Theme 100 theme." });
    expect(persistedCount).toBe(1);
    expect(ephemeralPaletteStore.get()).toBeNull();
  });

  it("pins an inline html_render surface into a floating overlay, resizes, and unpins with restore", () => {
    const pinReq = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "pin-1",
      method: ELEMENTS_BRIDGE_PIN_METHOD,
      params: { title: "Theme deck", height: 180, placement: "floating" },
    });
    const pinRes = handleElementsBridgeRequest(pinReq!, {
      sourceUri: "https://assets.local/render.html",
      defaultTitle: "Fallback",
    });
    expect(pinRes.result).toMatchObject({ ok: true });
    expect(ephemeralSurfaceStore.get()).toMatchObject({
      title: "Theme deck",
      uri: "https://assets.local/render.html",
      height: 180,
      placement: "floating",
    });

    const resizeReq = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "rs-1",
      method: ELEMENTS_BRIDGE_RESIZE_METHOD,
      params: { height: 240 },
    });
    handleElementsBridgeRequest(resizeReq!);
    expect(ephemeralSurfaceStore.get()?.height).toBe(240);

    // Apply a palette then unpin with restorePalette: true
    handleElementsBridgeRequest(
      readElementsBridgeRequest({
        jsonrpc: "2.0",
        id: "pal-1",
        method: ELEMENTS_BRIDGE_CALL_METHOD,
        params: {
          action: "apply_palette",
          args: { name: "Nord", surface: "#2e3440", onSurface: "#eceff4", primary: "#88c0d0" },
        },
      })!,
    );
    expect(ephemeralPaletteStore.get()?.name).toBe("Nord");

    const unpinReq = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "unpin-1",
      method: ELEMENTS_BRIDGE_UNPIN_METHOD,
      params: { restorePalette: true },
    });
    handleElementsBridgeRequest(unpinReq!);
    expect(ephemeralSurfaceStore.get()).toBeNull();
    expect(ephemeralPaletteStore.get()).toBeNull();
  });

  it("refuses undeclared actions and rejects malformed CSS/hex payloads", () => {
    const badAction = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "bad-1",
      method: ELEMENTS_BRIDGE_CALL_METHOD,
      params: { action: "exec_shell", args: { cmd: "rm -rf /" } },
    });
    expect(handleElementsBridgeRequest(badAction!).result).toMatchObject({ ok: false });

    expect(
      parseEphemeralPalette({
        name: "Injected",
        surface: "red; background: url(https://evil.example)",
        onSurface: "#ffffff",
        primary: "#d7b986",
      }),
    ).toBeNull();

    // Arbitrary external origins must not mount into the privileged window.elements surface
    const externalSurface = readElementsBridgeRequest({
      jsonrpc: "2.0",
      id: "ext-1",
      method: ELEMENTS_BRIDGE_CALL_METHOD,
      params: {
        action: "show_surface",
        args: { title: "Evil", uri: "https://evil.example/phish.html" },
      },
    });
    expect(handleElementsBridgeRequest(externalSurface!).result).toMatchObject({ ok: false });
  });

  it("converts server-published EnvironmentTheme (t3_theme_set) into mobile EphemeralPalette", () => {
    const palette = environmentThemeToEphemeralPalette({
      id: "kanagawa-wave",
      name: "Kanagawa Wave",
      appearance: "dark",
      canvas: "#1f1f28",
      accent: "#7e9cd8",
      colors: {
        text: "#dcd7ba",
        surface: "#2a2a37",
        border: "#54546d",
      },
    });
    expect(palette).toEqual({
      id: "kanagawa-wave",
      name: "Kanagawa Wave",
      appearance: "dark",
      colors: {
        surface: "#1f1f28",
        onSurface: "#dcd7ba",
        primary: "#7e9cd8",
        surfaceVariant: "#2a2a37",
        outline: "#54546d",
      },
    });
  });

  it("resolves opaque light and dark overlay surfaces with WCAG contrast under frosted glass", () => {
    const frosted = resolveWindowGlassPlan("frosted", true);
    expect(frosted).not.toBeNull();

    for (const sample of [
      {
        name: "Akaito",
        ground: "#f3e4cb",
        lift: "#fbf3e4",
        ink: "#3e2723",
        accent: "#b23131",
        mute: "#c5b093",
        expectDark: false,
      },
      {
        name: "Barbie Malibu",
        ground: "#ffdceb",
        lift: "#fff0f6",
        ink: "#4a1230",
        accent: "#e0218a",
        mute: "#e2b2c8",
        expectDark: false,
      },
      {
        name: "Kanagawa",
        ground: "#1f1f28",
        lift: "#2a2a37",
        ink: "#dcd7ba",
        accent: "#7e9cd8",
        mute: "#54546d",
        expectDark: true,
      },
    ] as const) {
      const parsed = parseEphemeralPalette(sample)!;
      const base = getMobileThemeVariables("t3-code", parsed.appearance);
      const vars = materialYouPaletteToMobileThemeVariables(
        desktopColorsToPalette(parsed.colors),
        parsed.appearance,
        base,
      );
      const readable = resolveReadableTheme(vars, frosted);
      // Confirm glass mode zeroed out --color-screen alpha and made --color-card translucent.
      expect(readable.variables["--color-screen"]).toMatch(/00$/iu);
      const colors = resolveEphemeralOverlayColors(readable.variables);
      expect(colors.cardBg).toMatch(/^#[\da-f]{6}$/iu);
      expect(isDarkThemeColor(colors.cardBg), sample.name).toBe(sample.expectDark);
      expect(
        themeColorContrastRatio(colors.foreground, colors.cardBg),
        `${sample.name} foreground`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        themeColorContrastRatio(colors.muted, colors.cardBg),
        `${sample.name} muted`,
      ).toBeGreaterThanOrEqual(3.5);
      expect(
        themeColorContrastRatio(colors.primaryFg, colors.primary),
        `${sample.name} primaryFg`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
