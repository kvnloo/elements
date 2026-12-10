/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; spoken and toast copy is English-only. */
import { MOBILE_THEME_IDS, MOBILE_THEME_OPTIONS } from "../../lib/mobileTheme";
import {
  ELEMENTAL_MATERIALS,
  parseWindowGlassMode,
  WINDOW_GLASS_MODES,
  windowGlassLabel,
} from "../glass/windowGlass";
import {
  applyEphemeralPalette,
  clearEphemeralPalette,
  ephemeralPaletteStore,
  parseEphemeralPalette,
} from "./ephemeralPalette";
import {
  done,
  FONT_IDS,
  GLASS_ACCEPTED_ENUM,
  MONO_FONT_IDS,
  oneOf,
  parseFontChange,
  parseIntensity,
  parseStrength,
  parseStrictBool,
  parseThemeChoice,
  refuse,
  SCHEMES,
} from "./z0ActionParse";
import type { Z0ActionSpecs } from "./z0ActionTypes";
export const APPEARANCE_ACTIONS: Pick<
  Z0ActionSpecs,
  | "set_theme"
  | "apply_palette"
  | "save_palette"
  | "reset_palette"
  | "set_glass"
  | "set_blur"
  | "set_glass_material"
  | "set_glass_intensity"
  | "set_font"
> = {
  set_theme: {
    description:
      "Switch the color scheme (light, dark, system) OR a named theme palette (elements, ember, ocean, grove, iris, t3-chat, material-you, desktop).",
    properties: {
      mode: {
        type: "string",
        enum: [...SCHEMES, ...MOBILE_THEME_IDS, "elements"],
      },
    },
    required: ["mode"],
    parse: (raw) => {
      const choice = parseThemeChoice(raw);
      return choice ? { choice } : null;
    },
    slash: ["theme", "scheme"],
    slashArg: "mode",
    natural: [
      {
        pattern:
          /^(?:(?:turn on|switch to|use|enable|set)\s+)?(?:the\s+)?(dark|light|system)\s+(?:mode|theme|scheme)$/,
        args: (m) => ({ mode: m[1] }),
      },
      {
        pattern:
          /^(?:(?:switch to|use|set)\s+)?(?:the\s+)?(elements|ember|ocean|grove|iris|t3[- ]chat|material[- ]you|desktop)\s+theme$/,
        args: (m) => ({ mode: m[1] }),
      },
    ],
    palette: [
      ...SCHEMES.map((mode) => ({
        title: `Color scheme: ${mode}`,
        detail: "appearance",
        args: { mode },
      })),
      ...MOBILE_THEME_OPTIONS.map((opt) => ({
        title: `Theme: ${opt.label}`,
        detail: "palette",
        args: { mode: opt.id },
      })),
    ],
    run: ({ choice }, env) => {
      if (choice.kind === "scheme") {
        clearEphemeralPalette();
        env.setThemeMode(choice.mode);
        return done(
          choice.mode === "system"
            ? "Following the system theme."
            : `Switched to ${choice.mode} mode.`,
        );
      }
      if (!env.setThemeId) {
        return refuse("Named theme switching is not available in this build.");
      }
      clearEphemeralPalette();
      env.setThemeId(choice.themeId);
      return done(`Switched to ${choice.label} theme.`);
    },
  },
  apply_palette: {
    description:
      "Apply any custom or Omarchy-style color palette live across the entire Elements app immediately without restarting. Accepts hex colors (`surface`/`ground`, `onSurface`/`ink`, `primary`/`accent`, optional `surfaceVariant`/`lift`, `secondary`, `outline`/`mute`, `error`, `shadow`/`pit`, `name`, `appearance`). Set `persist: true` to save it permanently.",
    properties: {
      name: { type: "string" },
      id: { type: "string" },
      surface: { type: "string" },
      onSurface: { type: "string" },
      primary: { type: "string" },
      onPrimary: { type: "string" },
      secondary: { type: "string" },
      surfaceVariant: { type: "string" },
      outline: { type: "string" },
      error: { type: "string" },
      shadow: { type: "string" },
      ground: { type: "string" },
      ink: { type: "string" },
      accent: { type: "string" },
      lift: { type: "string" },
      mute: { type: "string" },
      pit: { type: "string" },
      on_accent: { type: "string" },
      appearance: { type: "string", enum: ["light", "dark"] },
      persist: { type: "boolean" },
    },
    required: [],
    parse: (raw) => {
      const source = raw.palette ?? raw;
      const palette = parseEphemeralPalette(source);
      if (!palette) return null;
      const persist = raw.persist === true;
      return { palette, persist };
    },
    slash: ["palette"],
    slashArg: "palette",
    natural: [],
    palette: [
      {
        title: "Preview palette: Tokyo Night",
        detail: "dynamic theme",
        args: {
          name: "Tokyo Night",
          surface: "#1a1b26",
          onSurface: "#c0caf5",
          primary: "#7aa2f7",
          surfaceVariant: "#24283b",
          outline: "#414868",
        },
      },
      {
        title: "Preview palette: Gruvbox Dark",
        detail: "dynamic theme",
        args: {
          name: "Gruvbox Dark",
          surface: "#282828",
          onSurface: "#ebdbb2",
          primary: "#d79921",
          surfaceVariant: "#3c3836",
          outline: "#665c54",
        },
      },
    ],
    run: ({ palette, persist }, env) => {
      applyEphemeralPalette(palette);
      if (persist && env.persistEphemeralPalette) {
        env.persistEphemeralPalette();
        return done(`Saved ${palette.name} theme.`, { palette, persisted: true });
      }
      return done(`Previewing ${palette.name}.`, { palette, persisted: false });
    },
  },
  save_palette: {
    description:
      "Permanently save the currently previewed custom/ephemeral theme palette as your active theme.",
    properties: {},
    required: [],
    parse: () => ({}),
    slash: ["keep-theme", "save-palette"],
    slashArg: null,
    natural: [{ pattern: /^(?:keep|save)\s+this\s+(?:theme|palette)$/, args: () => ({}) }],
    palette: [{ title: "Keep previewed theme", detail: "appearance", args: {} }],
    run: (_args, env) => {
      const current = ephemeralPaletteStore.get();
      if (!current) return refuse("There is no previewed palette to save.");
      if (!env.persistEphemeralPalette) {
        return refuse("Saving custom palettes is not available in this build.");
      }
      const saved = env.persistEphemeralPalette();
      return saved
        ? done(`Saved ${current.name} theme.`, { palette: current, persisted: true })
        : done(`Keeping ${current.name} for this session.`, { palette: current, persisted: false });
    },
  },
  reset_palette: {
    description:
      "Clear the active ephemeral theme preview and restore the saved theme, or pass `keep: true` to save the previewed palette permanently.",
    properties: {
      keep: { type: "boolean" },
    },
    required: [],
    parse: (raw) => {
      if (raw.keep === undefined || raw.keep === "") return { keep: false };
      const word = typeof raw.keep === "string" ? raw.keep.trim().toLowerCase() : "";
      if (word === "keep" || word === "save") return { keep: true };
      const parsed = parseStrictBool(raw.keep);
      return parsed === null ? null : { keep: parsed };
    },
    slash: ["reset-palette", "revert-theme"],
    slashArg: "keep",
    natural: [
      {
        pattern: /^(?:reset|revert|restore)\s+(?:the\s+)?(?:theme|palette)$/,
        args: () => ({ keep: false }),
      },
    ],
    palette: [{ title: "Reset theme preview", detail: "appearance", args: { keep: false } }],
    run: ({ keep }, env) => {
      const current = ephemeralPaletteStore.get();
      if (keep) {
        if (!current) return refuse("There is no previewed palette to save.");
        if (!env.persistEphemeralPalette) {
          return refuse("Saving custom palettes is not available in this build.");
        }
        const saved = env.persistEphemeralPalette();
        return saved
          ? done(`Saved ${current.name} theme.`, { palette: current, persisted: true })
          : done(`Keeping ${current.name} for this session.`, {
              palette: current,
              persisted: false,
            });
      }
      clearEphemeralPalette();
      return done("Restored your saved theme.");
    },
  },
  set_glass: {
    description:
      "Set the window glass mode using its label (Solid, Clear, Frost, Blurry, Smoke, Liquid) or key (off, clear, frosted, milk, smoke, prism).",
    properties: { mode: { type: "string", enum: [...new Set(GLASS_ACCEPTED_ENUM)] } },
    required: ["mode"],
    parse: (raw) => {
      const mode = parseWindowGlassMode(raw.mode);
      return mode ? { mode } : null;
    },
    slash: ["glass"],
    slashArg: "mode",
    natural: [
      {
        pattern: /^(?:(?:set|use)\s+)?glass(?:\s+mode)?\s+(?:to\s+)?(\w+)$/,
        args: (m) => ({ mode: m[1] }),
      },
      {
        pattern: /^(solid|off|clear|frost|frosted|blurry|milk|smoke|liquid|prism)\s+glass$/,
        args: (m) => ({ mode: m[1] }),
      },
    ],
    palette: WINDOW_GLASS_MODES.map((mode) => ({
      title: `Glass: ${windowGlassLabel(mode)}`,
      detail: "appearance",
      args: { mode },
    })),
    run: ({ mode }, env) => {
      env.setWindowGlass(mode);
      const label = windowGlassLabel(mode);
      return done(mode === "off" ? "Glass set to Solid." : `Glass set to ${label}.`);
    },
  },
  set_blur: {
    description: "Set the glass blur strength, as a percent from 0 to 100.",
    properties: { strength: { type: "number", minimum: 0, maximum: 100 } },
    required: ["strength"],
    parse: (raw) => {
      const strength = parseStrength(raw.strength);
      return strength === null ? null : { strength };
    },
    slash: ["blur"],
    slashArg: "strength",
    natural: [
      {
        pattern: /^(?:set\s+)?blur(?:\s+strength)?\s+(?:to\s+)?(\d{1,3})\s*%?$/,
        args: (m) => ({ strength: m[1] }),
      },
    ],
    palette: [0, 0.25, 0.5, 0.75, 1].map((strength) => ({
      title: `Blur: ${strength * 100}%`,
      detail: "appearance",
      args: { strength },
    })),
    run: ({ strength }, env) => {
      env.setBlurStrength(strength);
      return done(`Blur at ${Math.round(strength * 100)} percent.`);
    },
  },
  set_glass_material: {
    description: `Set the glass shader material (${ELEMENTAL_MATERIALS.join(", ")}).`,
    properties: { material: { type: "string", enum: [...ELEMENTAL_MATERIALS] } },
    required: ["material"],
    parse: (raw) => {
      const material = oneOf(ELEMENTAL_MATERIALS, raw.material);
      return material ? { material } : null;
    },
    slash: ["material"],
    slashArg: "material",
    natural: [
      {
        pattern:
          /^(?:set\s+)?(?:glass\s+)?material\s+(?:to\s+)?(none|water|quartz|slate|basalt|limestone)$/,
        args: (m) => ({ material: m[1] }),
      },
    ],
    palette: ELEMENTAL_MATERIALS.map((material) => ({
      title: `Material: ${material}`,
      detail: "appearance",
      args: { material },
    })),
    run: ({ material }, env) => {
      if (!env.setWindowGlassMaterial) {
        return refuse("Glass material controls are not available in this build.");
      }
      env.setWindowGlassMaterial(material);
      return done(
        material === "none" ? "Glass material cleared." : `Glass material set to ${material}.`,
      );
    },
  },
  set_glass_intensity: {
    description: "Set the glass optical intensity, from 15 to 100 percent.",
    properties: { intensity: { type: "number", minimum: 15, maximum: 100 } },
    required: ["intensity"],
    parse: (raw) => {
      const intensity = parseIntensity(raw.intensity);
      return intensity === null ? null : { intensity };
    },
    slash: ["intensity"],
    slashArg: "intensity",
    natural: [
      {
        pattern: /^(?:set\s+)?(?:glass\s+)?intensity\s+(?:to\s+)?(\d{1,3})\s*%?$/,
        args: (m) => ({ intensity: m[1] }),
      },
    ],
    palette: [0.25, 0.5, 0.65, 0.85, 1].map((intensity) => ({
      title: `Glass intensity: ${Math.round(intensity * 100)}%`,
      detail: "appearance",
      args: { intensity },
    })),
    run: ({ intensity }, env) => {
      if (!env.setWindowGlassIntensity) {
        return refuse("Glass intensity controls are not available in this build.");
      }
      env.setWindowGlassIntensity(intensity);
      return done(`Glass intensity at ${Math.round(intensity * 100)} percent.`);
    },
  },
  set_font: {
    description:
      "Change typography settings: UI font family (`system`, `dm-sans`), monospace font (`system`, `meslo`), base text size (`11..22`), code font size (`8..18` or null), or terminal font size (`8..24` or null).",
    properties: {
      family: { type: "string", enum: [...FONT_IDS] },
      mono: { type: "string", enum: [...MONO_FONT_IDS] },
      size: { type: "number", minimum: 11, maximum: 22 },
      codeSize: { type: ["number", "null"] },
      terminalSize: { type: ["number", "null"] },
    },
    required: [],
    parse: parseFontChange,
    slash: ["font", "text-size"],
    slashArg: "spec",
    natural: [
      {
        pattern: /^(?:set\s+)?(?:font|text)\s+size\s+(?:to\s+)?(\d{2})$/,
        args: (m) => ({ size: m[1] }),
      },
      {
        pattern: /^(?:use|set)\s+(dm-sans|system)\s+font$/,
        args: (m) => ({ family: m[1] }),
      },
      {
        pattern: /^(?:use|set)\s+(meslo|system)\s+mono(?:\s+font)?$/,
        args: (m) => ({ mono: m[1] }),
      },
    ],
    palette: [
      { title: "Font size: 14px", detail: "typography", args: { size: 14 } },
      { title: "Font size: 16px", detail: "typography", args: { size: 16 } },
      { title: "Font size: 18px", detail: "typography", args: { size: 18 } },
      { title: "Font: DM Sans", detail: "typography", args: { family: "dm-sans" } },
      { title: "Font: System", detail: "typography", args: { family: "system" } },
      { title: "Mono font: Meslo", detail: "typography", args: { mono: "meslo" } },
    ],
    run: (change, env) => {
      const parts: string[] = [];
      if (change.family !== undefined) {
        if (!env.setFontId) return refuse("Font switching is not available in this build.");
        env.setFontId(change.family);
        parts.push(`font ${change.family}`);
      }
      if (change.mono !== undefined) {
        if (!env.setMonoFontId)
          return refuse("Mono font switching is not available in this build.");
        env.setMonoFontId(change.mono);
        parts.push(`mono ${change.mono}`);
      }
      if (change.size !== undefined) {
        if (!env.setBaseFontSize)
          return refuse("Text size controls are not available in this build.");
        env.setBaseFontSize(change.size);
        parts.push(`text size ${change.size}`);
      }
      if (change.codeSize !== undefined) {
        if (!env.setCodeFontSize) return refuse("Code font size is not available in this build.");
        env.setCodeFontSize(change.codeSize);
        parts.push(change.codeSize === null ? "code size auto" : `code size ${change.codeSize}`);
      }
      if (change.terminalSize !== undefined) {
        if (!env.setTerminalFontSize) {
          return refuse("Terminal font size is not available in this build.");
        }
        env.setTerminalFontSize(change.terminalSize);
        parts.push(
          change.terminalSize === null
            ? "terminal size auto"
            : `terminal size ${change.terminalSize}`,
        );
      }
      return done(`Updated ${parts.join(", ")}.`, change);
    },
  },
};
