import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { resolveHomeComposerIntent } from "../composer/homeComposerIntent";
import { getHomeExtraFilters, resetHomeExtraFilters } from "../filters/homeFilterStore";
import { drivingMode } from "./drivingMode";
import { clearEphemeralPalette, ephemeralPaletteStore } from "./ephemeralPalette";
import { dismissEphemeralSurface, ephemeralSurfaceStore } from "./ephemeralSurface";
import { speechBrief } from "./speechBrief";
import {
  registerZ0ActionEnv,
  runZ0Action,
  Z0_ACTION_IDS,
  Z0_ACTIONS,
  Z0_SETTING_KEYS,
  type Z0ActionEnv,
} from "./z0Action";
import { parseZ0ActionText } from "./z0ActionText";
import { isZ0VoiceTool, runZ0VoiceTool, z0ActionVoiceTools } from "./z0ActionVoice";

const calls: unknown[][] = [];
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
    calls.push(["persistPalette", ephemeralPaletteStore.get()?.name]);
    clearEphemeralPalette();
    return true;
  },
  patchPreferences: (patch) => calls.push(["patch", patch]),
  navigate: (href) => calls.push(["go", href]),
};
let unregister = () => {};

beforeEach(() => {
  calls.length = 0;
  drivingMode.set(false);
  speechBrief.set({ cards: [], open: false });
  clearEphemeralPalette();
  dismissEphemeralSurface();
  resetHomeExtraFilters();
  unregister = registerZ0ActionEnv(env);
});
afterEach(() => {
  unregister();
  clearEphemeralPalette();
  dismissEphemeralSurface();
});

describe("Z0Action registry parity", () => {
  it("gives every action a voice tool, a slash word, and a click preset", () => {
    const tools = z0ActionVoiceTools().map((tool) => tool.name);
    for (const id of Z0_ACTION_IDS) {
      expect(tools).toContain(`z0_${id}`);
      expect(isZ0VoiceTool(`z0_${id}`)).toBe(true);
      expect(Z0_ACTIONS[id].slash.length).toBeGreaterThan(0);
      expect(Z0_ACTIONS[id].palette.length).toBeGreaterThan(0);
    }
  });

  it("keeps voice tool names legal for the realtime API", () => {
    for (const tool of z0ActionVoiceTools()) {
      expect(String(tool.name)).toMatch(/^[a-z_][a-z_0-9]{0,63}$/);
    }
  });

  it("every click preset is accepted by its own parser", () => {
    for (const id of Z0_ACTION_IDS) {
      for (const preset of Z0_ACTIONS[id].palette) {
        expect(Z0_ACTIONS[id].parse(preset.args), `${id} ${preset.title}`).not.toBeNull();
      }
    }
  });

  it("Click, Text and Voice produce the same effect for the same ask", () => {
    const click = runZ0Action("set_theme", { mode: "dark" });
    const text = parseZ0ActionText("/theme dark");
    const typed = text && runZ0Action(text.id, text.raw);
    const voice = runZ0VoiceTool("z0_set_theme", { mode: "dark" });
    expect(calls).toEqual([
      ["theme", "dark"],
      ["theme", "dark"],
      ["theme", "dark"],
    ]);
    expect(typed).toEqual(click);
    expect(voice).toMatchObject({ ok: true, say: click.say });
  });
});

describe("Text surface", () => {
  it.each([
    ["/theme light", "set_theme", { mode: "light" }],
    ["/scheme dark", "set_theme", { mode: "dark" }],
    ["/theme ocean", "set_theme", { mode: "ocean" }],
    ["switch to ember theme", "set_theme", { mode: "ember" }],
    ["dark mode", "set_theme", { mode: "dark" }],
    ["Switch to system theme.", "set_theme", { mode: "system" }],
    ["/glass prism", "set_glass", { mode: "prism" }],
    ["/glass blurry", "set_glass", { mode: "blurry" }],
    ["/glass liquid", "set_glass", { mode: "liquid" }],
    ["blurry glass", "set_glass", { mode: "blurry" }],
    ["frosted glass", "set_glass", { mode: "frosted" }],
    ["blur 60%", "set_blur", { strength: "60" }],
    ["/filter hermes", "set_filter", { value: "hermes" }],
    ["/filter bot tek", "set_filter", { value: "bot tek" }],
    ["show only hermes threads", "set_filter", { kind: "harness", value: "hermes" }],
    ["clear filters", "set_filter", { value: "clear" }],
    ["/search kyrios", "search_threads", { query: "kyrios" }],
    ["/filters", "open_filters", {}],
    ["/driving", "set_driving_mode", {}],
    ["eyes-free mode", "set_driving_mode", { on: true }],
    ["stop driving mode", "set_driving_mode", { on: false }],
    ["go to settings", "navigate", { to: "settings" }],
    ["hide the brief", "hide_brief", {}],
  ])("%s", (input, id, raw) => {
    expect(parseZ0ActionText(input)).toEqual({ id, raw });
  });

  it("supports slashOnly mode inside Threads without hijacking natural prompts", () => {
    expect(parseZ0ActionText("/glass blurry", { slashOnly: true })).toEqual({
      id: "set_glass",
      raw: { mode: "blurry" },
    });
    expect(parseZ0ActionText("dark mode", { slashOnly: true })).toBeNull();
  });

  it("accepts canonical UI labels for glass and reads back canonical labels", () => {
    const blurry = runZ0Action("set_glass", { mode: "Blurry" });
    expect(blurry).toEqual({ ok: true, say: "Glass set to Blurry." });
    const liquid = runZ0Action("set_glass", { mode: "Liquid" });
    expect(liquid).toEqual({ ok: true, say: "Glass set to Liquid." });
    const solid = runZ0Action("set_glass", { mode: "Solid" });
    expect(solid).toEqual({ ok: true, say: "Glass set to Solid." });
    expect(calls).toEqual([
      ["glass", "milk"],
      ["glass", "prism"],
      ["glass", "off"],
    ]);
  });

  it("switches named theme palettes and updates Home filters identically via Text and Voice", () => {
    expect(runZ0Action("set_theme", { mode: "ocean" })).toEqual({
      ok: true,
      say: "Switched to Ocean theme.",
    });
    expect(calls).toContainEqual(["palette", "ocean"]);

    const voiceFilter = runZ0VoiceTool("z0_set_filter", { kind: "bot", value: "tek" });
    expect(voiceFilter).toEqual({ ok: true, say: "Showing tek Hermes chats." });
    expect(getHomeExtraFilters()).toMatchObject({ harness: "hermes", bot: "tek" });

    expect(runZ0Action("set_filter", { value: "clear" }).ok).toBe(true);
    expect(getHomeExtraFilters()).toMatchObject({ harness: null, bot: null, status: "all" });
  });

  it("leaves real prompts alone", () => {
    expect(parseZ0ActionText("fix the dark mode toggle so it persists after restart")).toBeNull();
    expect(parseZ0ActionText("what is driving the latency spike")).toBeNull();
    expect(parseZ0ActionText("/usage")).toBeNull();
    expect(parseZ0ActionText("/unknown thing")).toBeNull();
  });

  it("routes through the home composer intent", () => {
    expect(resolveHomeComposerIntent("/theme dark").kind).toBe("z0-action");
    expect(resolveHomeComposerIntent("dark mode").kind).toBe("z0-action");
    expect(resolveHomeComposerIntent("make the build dark").kind).toBe("new-task");
    expect(resolveHomeComposerIntent("/usage").kind).toBe("usage");
  });
});

describe("actions", () => {
  it("snaps blur to the slider step and accepts fractions or percents", () => {
    runZ0Action("set_blur", { strength: "62" });
    runZ0Action("set_blur", { strength: 0.5 });
    expect(calls).toEqual([
      ["blur", 0.6],
      ["blur", 0.5],
    ]);
  });

  it("refuses bad input instead of throwing", () => {
    expect(runZ0Action("set_theme", { mode: "purple" }).ok).toBe(false);
    expect(runZ0Action("set_blur", { strength: 900 }).ok).toBe(false);
    expect(runZ0Action("set_glass", {}).ok).toBe(false);
    expect(runZ0VoiceTool("z0_nope", {}).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("refuses everything until a host registers", () => {
    unregister();
    expect(runZ0Action("set_theme", { mode: "dark" }).ok).toBe(false);
  });

  it("navigate reports a route the build lacks", () => {
    unregister();
    unregister = registerZ0ActionEnv({
      ...env,
      navigate: () => {
        throw new Error("no route");
      },
    });
    expect(runZ0Action("navigate", { to: "call" }).ok).toBe(false);
  });

  it("shows, reopens and hides the speech brief", () => {
    const card = { v: "taku.feed-card/1", kind: "metric" };
    expect(runZ0Action("show_brief", {}).ok).toBe(false);
    expect(runZ0Action("show_brief", { cards: JSON.stringify([card]) }).ok).toBe(true);
    expect(speechBrief.get()).toEqual({ cards: [card], open: true });
    runZ0Action("hide_brief", {});
    expect(speechBrief.get().open).toBe(false);
    expect(runZ0Action("show_brief", {}).ok).toBe(true);
    expect(speechBrief.get().cards).toEqual([card]);
  });

  it("caps the brief and rejects non-object cards", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ i }));
    runZ0Action("show_brief", { cards: many });
    expect(speechBrief.get().cards).toHaveLength(4);
    expect(runZ0Action("show_brief", { cards: [1, 2] }).ok).toBe(false);
    expect(runZ0Action("show_brief", { cards: "not json" }).ok).toBe(false);
  });

  it("controls all settings, typography, glass material/intensity, palettes, and ephemeral surfaces with voice/text parity", () => {
    expect(runZ0VoiceTool("z0_set_glass_material", { material: "quartz" })).toMatchObject({
      ok: true,
    });
    expect(runZ0VoiceTool("z0_set_glass_intensity", { intensity: 85 })).toMatchObject({ ok: true });
    expect(
      runZ0VoiceTool("z0_set_font", { family: "dm-sans", mono: "meslo", size: 17 }),
    ).toMatchObject({
      ok: true,
    });
    expect(parseZ0ActionText("set font size to 18")).toEqual({
      id: "set_font",
      raw: { size: "18" },
    });
    expect(parseZ0ActionText("/setting tool_calls zen")).toEqual({
      id: "set_setting",
      raw: { spec: "tool_calls zen" },
    });
    expect(runZ0Action("set_setting", { spec: "tool_calls zen" })).toMatchObject({
      ok: true,
      say: "Tool call visibility set to zen.",
    });

    // Verify every declared setting key accepts a valid value through voice
    const validSettingSamples: Record<(typeof Z0_SETTING_KEYS)[number], unknown> = {
      codeWordBreak: true,
      mathRenderingEnabled: true,
      androidNavigationStyle: "one-ui",
      composerEnterBehavior: "send",
      followUpBehavior: "queue",
      projectGroupingEnabled: true,
      projectGroupingMode: "repository_path",
      toolCallVisibility: "hideSuccessful",
      workingShelfEnabled: false,
      liveActivitiesEnabled: true,
      useLastProjectForNewThreads: true,
      pullRequestHideTestFiles: true,
      pullRequestHideViewedFiles: false,
      crashReportsEnabled: false,
      connectionTracesEnabled: true,
      matchMyScreenOptIn: true,
      language: "en",
    };
    for (const key of Z0_SETTING_KEYS) {
      expect(
        runZ0VoiceTool("z0_set_setting", { key, value: validSettingSamples[key] }),
        `setting ${key}`,
      ).toMatchObject({ ok: true });
    }

    // Dynamic palette + ephemeral surface
    const pal = runZ0VoiceTool("z0_apply_palette", {
      name: "Everforest",
      ground: "#2d353b",
      ink: "#d3c6aa",
      accent: "#a7c080",
    });
    expect(pal).toMatchObject({ ok: true, say: "Previewing Everforest." });
    expect(ephemeralPaletteStore.get()?.name).toBe("Everforest");

    const surface = runZ0VoiceTool("z0_show_surface", {
      title: "Theme cycler",
      height: 160,
      placement: "floating",
      html: "<!doctype html><body><button>Next</button></body>",
    });
    expect(surface).toMatchObject({ ok: true, say: "Theme cycler is on screen." });
    expect(ephemeralSurfaceStore.get()?.title).toBe("Theme cycler");

    const state = runZ0VoiceTool("z0_get_state", {});
    expect(state).toMatchObject({ ok: true });

    expect(runZ0VoiceTool("z0_save_palette", {})).toMatchObject({
      ok: true,
      say: "Saved Everforest theme.",
    });
    expect(calls).toContainEqual(["persistPalette", "Everforest"]);

    expect(runZ0VoiceTool("z0_dismiss_surface", {})).toMatchObject({ ok: true });
    expect(ephemeralSurfaceStore.get()).toBeNull();
  });
});
