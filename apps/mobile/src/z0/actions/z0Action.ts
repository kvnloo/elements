/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; spoken and toast copy is English-only. */
import type { SidebarProjectGroupingMode } from "@t3tools/contracts";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";

import type { AndroidNavigationStyle } from "../../lib/androidNavigationStyle";
import type { ComposerEnterBehavior } from "../../lib/composerEnterBehavior";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { MobileFontId, MobileMonoFontId } from "../../lib/fontFamilies";
import { MOBILE_THEME_IDS, MOBILE_THEME_OPTIONS, type MobileThemeId } from "../../lib/mobileTheme";
import type { Preferences } from "../../persistence/mobile-preferences";
import {
  getHomeExtraFilters,
  HOME_STATUS_FILTERS,
  harnessDisplayLabel,
  normalizeHarnessId,
  resetHomeExtraFilters,
  setHomeBotFilter,
  setHomeFilterSheetOpen,
  setHomeHarnessFilter,
  setHomeSearchQuery,
  setHomeStatusFilter,
  type HomeStatusFilter,
} from "../filters/homeFilterStore";
import {
  ELEMENTAL_MATERIALS,
  normalizeWindowGlassBlurStrength,
  normalizeWindowGlassIntensity,
  parseWindowGlassMode,
  WINDOW_GLASS_LABELS,
  WINDOW_GLASS_MODES,
  windowGlassLabel,
  type ElementalMaterial,
  type WindowGlassMode,
} from "../glass/windowGlass";
import { Z0LIVE_ENABLED } from "../flag";
import { drivingMode } from "./drivingMode";
import {
  applyEphemeralPalette,
  clearEphemeralPalette,
  ephemeralPaletteStore,
  parseEphemeralPalette,
  type EphemeralPalette,
} from "./ephemeralPalette";
import {
  dismissEphemeralSurface,
  ephemeralSurfaceStore,
  parseShowEphemeralSurfaceInput,
  showEphemeralSurface,
  type ShowEphemeralSurfaceInput,
} from "./ephemeralSurface";
import { hideSpeechBrief, MAX_BRIEF_CARDS, showSpeechBrief } from "./speechBrief";

/**
 * One typed registry behind Click, Text, Voice, and Ephemeral UI (`window.elements.call`),
 * so every setting, palette, filter, route, and overlay stays in sync across modalities.
 */

export type Z0ThemeMode = "light" | "dark" | "system";

export const Z0_DESTINATIONS = {
  home: "/",
  settings: "/settings",
  appearance: "/settings/appearance",
  voice: "/settings/voice",
  keyboard: "/settings/keyboard",
  language: "/settings/language",
  notifications: "/settings/notifications",
  navigation: "/settings/navigation-tabs",
  "follow-ups": "/settings/follow-ups",
  "project-grouping": "/settings/project-grouping",
  "thread-rows": "/settings/thread-rows",
  environments: "/settings/environments",
  usage: "/settings/usage",
  about: "/settings/about",
  hermes: "/",
  call: "/z0/call",
  cards: "/z0/cards",
  surfaces: "/z0/surfaces",
  ripple: "/z0/ripple",
} as const;
export type Z0Destination = keyof typeof Z0_DESTINATIONS;

export const Z0_SETTING_KEYS = [
  "codeWordBreak",
  "mathRenderingEnabled",
  "androidNavigationStyle",
  "composerEnterBehavior",
  "followUpBehavior",
  "projectGroupingEnabled",
  "projectGroupingMode",
  "toolCallVisibility",
  "workingShelfEnabled",
  "liveActivitiesEnabled",
  "useLastProjectForNewThreads",
  "pullRequestHideTestFiles",
  "pullRequestHideViewedFiles",
  "crashReportsEnabled",
  "connectionTracesEnabled",
  "matchMyScreenOptIn",
  "language",
] as const;
export type Z0SettingKey = (typeof Z0_SETTING_KEYS)[number];

type ThemeChoice =
  | { readonly kind: "scheme"; readonly mode: Z0ThemeMode }
  | { readonly kind: "palette"; readonly themeId: MobileThemeId; readonly label: string };

type FilterChoice =
  | { readonly kind: "clear" }
  | { readonly kind: "harness"; readonly value: string }
  | { readonly kind: "bot"; readonly value: string }
  | { readonly kind: "status"; readonly value: HomeStatusFilter };

export interface Z0FontChange {
  readonly family?: MobileFontId;
  readonly mono?: MobileMonoFontId;
  readonly size?: number;
  readonly codeSize?: number | null;
  readonly terminalSize?: number | null;
}

export interface Z0SettingChange {
  readonly key: Z0SettingKey;
  readonly value: Preferences[Z0SettingKey];
  readonly label: string;
}

export interface Z0AppStateSnapshot {
  readonly themeMode: Z0ThemeMode;
  readonly themeId: MobileThemeId;
  readonly themeAppearance: "light" | "dark";
  readonly ephemeralPalette: EphemeralPalette | null;
  readonly windowGlass: WindowGlassMode;
  readonly windowGlassMaterial: ElementalMaterial;
  readonly windowGlassIntensity: number;
  readonly windowGlassBlurStrength: number;
  readonly fontId: MobileFontId;
  readonly monoFontId: MobileMonoFontId;
  readonly baseFontSize: number;
  readonly codeFontSize: number | null;
  readonly terminalFontSize: number | null;
  readonly settings: Partial<Pick<Preferences, Z0SettingKey>>;
  readonly filters: ReturnType<typeof getHomeExtraFilters>;
  readonly drivingMode: boolean;
  readonly surface: {
    readonly id: string;
    readonly title: string;
    readonly placement: string;
    readonly height: number;
    readonly collapsed: boolean;
  } | null;
  readonly themeVariables?: Readonly<Record<string, string>>;
  readonly availableActions: ReadonlyArray<Z0ActionId>;
}

interface Z0ActionArgs {
  set_theme: { readonly choice: ThemeChoice };
  apply_palette: { readonly palette: EphemeralPalette; readonly persist: boolean };
  save_palette: Record<string, never>;
  reset_palette: { readonly keep: boolean };
  set_glass: { readonly mode: WindowGlassMode };
  set_blur: { readonly strength: number };
  set_glass_material: { readonly material: ElementalMaterial };
  set_glass_intensity: { readonly intensity: number };
  set_font: Z0FontChange;
  set_setting: Z0SettingChange;
  get_state: Record<string, never>;
  set_driving_mode: { readonly on: boolean };
  set_filter: { readonly filter: FilterChoice };
  search_threads: { readonly query: string };
  open_filters: { readonly open: boolean };
  navigate: { readonly to: Z0Destination };
  show_brief: { readonly cards?: ReadonlyArray<unknown> };
  hide_brief: Record<string, never>;
  show_surface: ShowEphemeralSurfaceInput;
  dismiss_surface: { readonly restorePalette: boolean };
}
export type Z0ActionId = keyof Z0ActionArgs;

export interface Z0ActionResult {
  readonly ok: boolean;
  /** One short sentence, safe to read aloud. Voice speaks it; Text and Click show it as a toast. */
  readonly say: string;
  /** Structured state payload for callers that inspect results (Voice tools, `window.elements`). */
  readonly data?: unknown;
}

/** Everything an action does to the app that is not plain store state. Registered by `Z0ActionHost`. */
export interface Z0ActionEnv {
  setThemeMode(mode: Z0ThemeMode): void;
  setThemeId?(themeId: MobileThemeId): void;
  setWindowGlass(mode: WindowGlassMode): void;
  setBlurStrength(strength: number): void;
  setWindowGlassMaterial?(material: ElementalMaterial): void;
  setWindowGlassIntensity?(intensity: number): void;
  setBaseFontSize?(size: number): void;
  setFontId?(fontId: MobileFontId): void;
  setMonoFontId?(monoFontId: MobileMonoFontId): void;
  setCodeFontSize?(size: number | null): void;
  setTerminalFontSize?(size: number | null): void;
  persistEphemeralPalette?(): boolean;
  patchPreferences?(patch: Partial<Preferences>): void;
  getStateSnapshot?(): Omit<
    Z0AppStateSnapshot,
    "filters" | "drivingMode" | "surface" | "availableActions"
  >;
  /** Throws when the href is not a route in this build. */
  navigate(href: string): void;
}

type Raw = Record<string, unknown>;

interface Z0ActionSpec<A> {
  readonly description: string;
  /** JSON-schema `properties` of the voice tool; an empty object means no arguments. */
  readonly properties: Record<string, unknown>;
  readonly required: ReadonlyArray<string>;
  /** Boundary: model or user input in, typed args or null out. Strings are coerced, so Text and Voice share it. */
  parse(raw: Raw): A | null;
  /** `/word` forms; the text after the word becomes `raw[slashArg]`. */
  readonly slash: ReadonlyArray<string>;
  readonly slashArg: string | null;
  /** Whole-utterance phrases only, so a real prompt to an agent is never hijacked. */
  readonly natural: ReadonlyArray<{ pattern: RegExp; args(match: RegExpMatchArray): Raw }>;
  /** Click surface: one command-palette row per preset. */
  readonly palette: ReadonlyArray<{ title: string; detail: string; args: Raw }>;
  run(args: A, env: Z0ActionEnv): Z0ActionResult;
}

const done = (say: string, data?: unknown): Z0ActionResult =>
  data === undefined ? { ok: true, say } : { ok: true, say, data };
const refuse = (say: string): Z0ActionResult => ({ ok: false, say });

const oneOf = <T extends string>(options: ReadonlyArray<T>, value: unknown): T | null => {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return options.find((option) => option.toLowerCase() === word) ?? null;
};

const SCHEMES: ReadonlyArray<Z0ThemeMode> = ["light", "dark", "system"];
const DESTINATIONS = Object.keys(Z0_DESTINATIONS) as ReadonlyArray<Z0Destination>;
const STATUS_IDS = HOME_STATUS_FILTERS.map((s) => s.id);
const GLASS_ACCEPTED_ENUM = [
  ...WINDOW_GLASS_MODES,
  ...Object.values(WINDOW_GLASS_LABELS).map((label) => label.toLowerCase()),
];
const FONT_IDS: ReadonlyArray<MobileFontId> = ["system", "dm-sans"];
const MONO_FONT_IDS: ReadonlyArray<MobileMonoFontId> = ["system", "meslo"];
const NAV_STYLES: ReadonlyArray<AndroidNavigationStyle> = ["one-ui", "material"];
const ENTER_BEHAVIORS: ReadonlyArray<ComposerEnterBehavior> = ["send", "newline"];
const FOLLOW_UP_BEHAVIORS: ReadonlyArray<FollowUpBehavior> = ["queue", "steer"];
const GROUPING_MODES: ReadonlyArray<SidebarProjectGroupingMode> = [
  "repository",
  "repository_path",
  "separate",
];
const TOOL_VISIBILITIES: ReadonlyArray<ToolCallVisibility> = [
  "showAll",
  "hideSuccessful",
  "hideAll",
  "zen",
];

const THEME_PALETTE_ALIASES: ReadonlyMap<
  string,
  { readonly id: MobileThemeId; readonly label: string }
> = new Map([
  ...MOBILE_THEME_OPTIONS.flatMap((opt) => [
    [opt.id.toLowerCase(), { id: opt.id, label: opt.label }] as const,
    [opt.label.toLowerCase(), { id: opt.id, label: opt.label }] as const,
  ]),
  ["elements", { id: "t3-code", label: "elements" }],
  ["default", { id: "t3-code", label: "elements" }],
  ["material you", { id: "material-you", label: "Material You" }],
  ["t3 chat", { id: "t3-chat", label: "T3 Chat" }],
]);

const SETTING_KEY_ALIASES: ReadonlyMap<string, Z0SettingKey> = new Map([
  ...Z0_SETTING_KEYS.map((key) => [key.toLowerCase(), key] as const),
  ["code_word_break", "codeWordBreak"],
  ["word_break", "codeWordBreak"],
  ["word-break", "codeWordBreak"],
  ["wrap_code", "codeWordBreak"],
  ["math", "mathRenderingEnabled"],
  ["math_rendering", "mathRenderingEnabled"],
  ["latex", "mathRenderingEnabled"],
  ["nav_style", "androidNavigationStyle"],
  ["navigation_style", "androidNavigationStyle"],
  ["android_navigation", "androidNavigationStyle"],
  ["enter_behavior", "composerEnterBehavior"],
  ["enter", "composerEnterBehavior"],
  ["follow_up", "followUpBehavior"],
  ["followup", "followUpBehavior"],
  ["project_grouping", "projectGroupingEnabled"],
  ["grouping", "projectGroupingEnabled"],
  ["grouping_mode", "projectGroupingMode"],
  ["project_grouping_mode", "projectGroupingMode"],
  ["tool_calls", "toolCallVisibility"],
  ["tool_call_visibility", "toolCallVisibility"],
  ["tools", "toolCallVisibility"],
  ["working_shelf", "workingShelfEnabled"],
  ["live_activities", "liveActivitiesEnabled"],
  ["last_project", "useLastProjectForNewThreads"],
  ["hide_test_files", "pullRequestHideTestFiles"],
  ["hide_viewed_files", "pullRequestHideViewedFiles"],
  ["crash_reports", "crashReportsEnabled"],
  ["connection_traces", "connectionTracesEnabled"],
  ["match_my_screen", "matchMyScreenOptIn"],
  ["locale", "language"],
  ["lang", "language"],
]);

const SETTING_LABELS: Readonly<Record<Z0SettingKey, string>> = {
  codeWordBreak: "Code line wrap",
  mathRenderingEnabled: "Math rendering",
  androidNavigationStyle: "Navigation style",
  composerEnterBehavior: "Enter key behavior",
  followUpBehavior: "Follow-up behavior",
  projectGroupingEnabled: "Project grouping",
  projectGroupingMode: "Project grouping mode",
  toolCallVisibility: "Tool call visibility",
  workingShelfEnabled: "Working shelf",
  liveActivitiesEnabled: "Live activities",
  useLastProjectForNewThreads: "Use last project for new threads",
  pullRequestHideTestFiles: "Hide PR test files",
  pullRequestHideViewedFiles: "Hide viewed PR files",
  crashReportsEnabled: "Crash reports",
  connectionTracesEnabled: "Connection traces",
  matchMyScreenOptIn: "Match my screen",
  language: "Language",
};

const BOOLEAN_SETTINGS = new Set<Z0SettingKey>([
  "codeWordBreak",
  "mathRenderingEnabled",
  "projectGroupingEnabled",
  "workingShelfEnabled",
  "liveActivitiesEnabled",
  "useLastProjectForNewThreads",
  "pullRequestHideTestFiles",
  "pullRequestHideViewedFiles",
  "crashReportsEnabled",
  "connectionTracesEnabled",
  "matchMyScreenOptIn",
]);

function parseThemeChoice(raw: Raw): ThemeChoice | null {
  const value = raw.mode ?? raw.theme ?? raw.name;
  if (typeof value !== "string") return null;
  const word = value.trim().toLowerCase();
  const scheme = oneOf(SCHEMES, word);
  if (scheme) return { kind: "scheme", mode: scheme };
  const palette = THEME_PALETTE_ALIASES.get(word);
  if (palette) return { kind: "palette", themeId: palette.id, label: palette.label };
  return null;
}

function parseFilterChoice(raw: Raw): FilterChoice | null {
  if (raw.clear === true) return { kind: "clear" };
  const text = typeof raw.value === "string" ? raw.value.trim().toLowerCase() : "";
  if (text === "clear" || text === "reset" || text === "all" || text === "none") {
    return { kind: "clear" };
  }
  const explicitKind = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "";
  if (explicitKind === "clear") return { kind: "clear" };
  if (explicitKind === "harness" && text)
    return { kind: "harness", value: normalizeHarnessId(text) };
  if (explicitKind === "bot" && text) return { kind: "bot", value: text };
  if (explicitKind === "status") {
    const normalized = text.replace(/\s+/g, "_");
    const status = oneOf(STATUS_IDS, normalized);
    return status ? { kind: "status", value: status } : null;
  }
  // Parse single-string slash form: "harness hermes", "bot tek", "status working", "hermes"
  const parts = text.split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts[0] === "harness" && parts[1]) {
    return { kind: "harness", value: normalizeHarnessId(parts.slice(1).join(" ")) };
  }
  if ((parts[0] === "bot" || parts[0] === "profile") && parts[1]) {
    return { kind: "bot", value: parts[1] };
  }
  if (parts[0] === "status" && parts[1]) {
    const status = oneOf(STATUS_IDS, parts.slice(1).join("_"));
    return status ? { kind: "status", value: status } : null;
  }
  const statusDirect = oneOf(STATUS_IDS, parts.join("_"));
  if (statusDirect && statusDirect !== "all") return { kind: "status", value: statusDirect };
  const harnessDirect = normalizeHarnessId(text);
  if (
    ["hermes", "claude", "antigravity", "codex", "opencode", "cursor", "kiro", "pi"].includes(
      harnessDirect,
    )
  ) {
    return { kind: "harness", value: harnessDirect };
  }
  return { kind: "bot", value: parts[0]! };
}

/** "on", "off", true, false, or nothing (a bare `/driving` means on). */
function parseSwitch(value: unknown): boolean | null {
  if (value === undefined || value === "") return true;
  if (typeof value === "boolean") return value;
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["on", "true", "yes", "start", "enable", "open"].includes(word)) return true;
  if (["off", "false", "no", "stop", "disable", "close"].includes(word)) return false;
  return null;
}

/** Strict boolean parse (requires an explicit value). */
function parseStrictBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return null;
  const word = value.trim().toLowerCase();
  if (["on", "true", "yes", "enable", "enabled", "1"].includes(word)) return true;
  if (["off", "false", "no", "disable", "disabled", "0"].includes(word)) return false;
  return null;
}

/** 0..1, or a percent when above 1 ("blur 60" and 0.6 are the same ask). Snapped like the Settings slider. */
function parseStrength(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value.replace("%", "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return null;
  return normalizeWindowGlassBlurStrength(n > 1 ? n / 100 : n);
}

/** 0.15..1, or percent 15..100. */
function parseIntensity(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value.replace("%", "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return null;
  return normalizeWindowGlassIntensity(n > 1 ? n / 100 : n);
}

function parseBoundedInt(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value.replace(/px|pt/giu, "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function parseFontChange(raw: Raw): Z0FontChange | null {
  // Handle single-string slash arg: "/font 18", "/font dm-sans", "/font mono meslo"
  if (typeof raw.spec === "string") {
    const parts = raw.spec.trim().toLowerCase().split(/\s+/u).filter(Boolean);
    if (parts.length === 0) return null;
    if (parts[0] === "mono" && parts[1]) {
      const mono = oneOf(MONO_FONT_IDS, parts[1]);
      return mono ? { mono } : null;
    }
    const maybeSize = parseBoundedInt(parts[0], 11, 22);
    if (maybeSize !== null) return { size: maybeSize };
    const family = oneOf(FONT_IDS, parts[0]);
    if (family) return { family };
    const mono = oneOf(MONO_FONT_IDS, parts[0]);
    if (mono) return { mono };
    return null;
  }

  let family: MobileFontId | undefined;
  let mono: MobileMonoFontId | undefined;
  let size: number | undefined;
  let codeSize: number | null | undefined;
  let terminalSize: number | null | undefined;

  if (raw.family !== undefined) {
    const parsed = oneOf(FONT_IDS, raw.family);
    if (!parsed) return null;
    family = parsed;
  }
  if (raw.mono !== undefined) {
    const parsed = oneOf(MONO_FONT_IDS, raw.mono);
    if (!parsed) return null;
    mono = parsed;
  }
  if (raw.size !== undefined) {
    const parsed = parseBoundedInt(raw.size, 11, 22);
    if (parsed === null) return null;
    size = parsed;
  }
  if (raw.codeSize !== undefined) {
    if (raw.codeSize === null || raw.codeSize === "auto") {
      codeSize = null;
    } else {
      const parsed = parseBoundedInt(raw.codeSize, 8, 18);
      if (parsed === null) return null;
      codeSize = parsed;
    }
  }
  if (raw.terminalSize !== undefined) {
    if (raw.terminalSize === null || raw.terminalSize === "auto") {
      terminalSize = null;
    } else {
      const parsed = parseBoundedInt(raw.terminalSize, 8, 24);
      if (parsed === null) return null;
      terminalSize = parsed;
    }
  }

  if (
    family === undefined &&
    mono === undefined &&
    size === undefined &&
    codeSize === undefined &&
    terminalSize === undefined
  ) {
    return null;
  }
  return {
    ...(family !== undefined ? { family } : {}),
    ...(mono !== undefined ? { mono } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(codeSize !== undefined ? { codeSize } : {}),
    ...(terminalSize !== undefined ? { terminalSize } : {}),
  };
}

function parseSettingChange(raw: Raw): Z0SettingChange | null {
  let rawKey = raw.key;
  let rawValue = raw.value;
  if (typeof raw.spec === "string") {
    const trimmed = raw.spec.trim();
    const space = trimmed.search(/\s+/u);
    if (space <= 0) return null;
    rawKey = trimmed.slice(0, space);
    rawValue = trimmed.slice(space).trim();
  }
  if (typeof rawKey !== "string") return null;
  const key = SETTING_KEY_ALIASES.get(rawKey.trim().toLowerCase());
  if (!key) return null;
  const label = SETTING_LABELS[key];

  if (BOOLEAN_SETTINGS.has(key)) {
    const bool = parseStrictBool(rawValue);
    if (bool === null) return null;
    return { key, value: bool, label };
  }
  if (key === "androidNavigationStyle") {
    const v = oneOf(NAV_STYLES, rawValue);
    return v ? { key, value: v, label } : null;
  }
  if (key === "composerEnterBehavior") {
    const v = oneOf(ENTER_BEHAVIORS, rawValue);
    return v ? { key, value: v, label } : null;
  }
  if (key === "followUpBehavior") {
    const v = oneOf(FOLLOW_UP_BEHAVIORS, rawValue);
    return v ? { key, value: v, label } : null;
  }
  if (key === "projectGroupingMode") {
    const normalized =
      typeof rawValue === "string"
        ? rawValue
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/gu, "_")
        : "";
    const v = oneOf(GROUPING_MODES, normalized);
    return v ? { key, value: v, label } : null;
  }
  if (key === "toolCallVisibility") {
    const normalized =
      typeof rawValue === "string"
        ? rawValue
            .trim()
            .toLowerCase()
            .replace(/[\s_-]+/gu, "")
        : "";
    const mapped: Record<string, ToolCallVisibility> = {
      showall: "showAll",
      all: "showAll",
      hidesuccessful: "hideSuccessful",
      minimal: "hideSuccessful",
      hideall: "hideAll",
      none: "hideAll",
      zen: "zen",
    };
    const v = mapped[normalized] ?? oneOf(TOOL_VISIBILITIES, rawValue);
    return v ? { key, value: v, label } : null;
  }
  if (key === "language") {
    if (typeof rawValue !== "string") return null;
    const trimmed = rawValue.trim();
    if (!/^(?:system|[a-z]{2}(?:-[A-Za-z]{2,4})?)$/u.test(trimmed)) return null;
    return { key, value: trimmed, label };
  }
  return null;
}

/** undefined: not supplied. null: supplied but unusable. */
function parseCards(value: unknown): ReadonlyArray<unknown> | undefined | null {
  if (value === undefined || value === "") return undefined;
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const list: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [parsed];
  return list.length > 0 && list.every((card) => typeof card === "object" && card !== null)
    ? list
    : null;
}

function buildStateSnapshot(env: Z0ActionEnv): Z0AppStateSnapshot {
  const base = env.getStateSnapshot?.();
  const activeSurface = ephemeralSurfaceStore.get();
  return {
    themeMode: base?.themeMode ?? "system",
    themeId: base?.themeId ?? "t3-code",
    themeAppearance: base?.themeAppearance ?? "dark",
    ephemeralPalette: ephemeralPaletteStore.get(),
    windowGlass: base?.windowGlass ?? "off",
    windowGlassMaterial: base?.windowGlassMaterial ?? "none",
    windowGlassIntensity: base?.windowGlassIntensity ?? 0.65,
    windowGlassBlurStrength: base?.windowGlassBlurStrength ?? 0.6,
    fontId: base?.fontId ?? "system",
    monoFontId: base?.monoFontId ?? "system",
    baseFontSize: base?.baseFontSize ?? 15,
    codeFontSize: base?.codeFontSize ?? null,
    terminalFontSize: base?.terminalFontSize ?? null,
    settings: base?.settings ?? {},
    filters: getHomeExtraFilters(),
    drivingMode: drivingMode.get(),
    surface: activeSurface
      ? {
          id: activeSurface.id,
          title: activeSurface.title,
          placement: activeSurface.placement,
          height: activeSurface.height,
          collapsed: activeSurface.collapsed,
        }
      : null,
    ...(base?.themeVariables ? { themeVariables: base.themeVariables } : {}),
    availableActions: Z0_ACTION_IDS,
  };
}

export const Z0_ACTIONS: { readonly [K in Z0ActionId]: Z0ActionSpec<Z0ActionArgs[K]> } = {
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
  set_setting: {
    description: `Update any Elements app setting by key (${Z0_SETTING_KEYS.join(", ")}). Supports booleans (on/off), androidNavigationStyle (one-ui/material), composerEnterBehavior (send/newline), followUpBehavior (queue/steer), projectGroupingMode (repository/repository_path/separate), toolCallVisibility (showAll/hideSuccessful/hideAll/zen), and language.`,
    properties: {
      key: { type: "string", enum: [...Z0_SETTING_KEYS] },
      value: { type: ["boolean", "string"] },
    },
    required: ["key", "value"],
    parse: parseSettingChange,
    slash: ["setting", "pref"],
    slashArg: "spec",
    natural: [
      {
        pattern:
          /^(?:turn\s+(on|off)|enable|disable)\s+(code\s+wrap|word\s+break|math\s+rendering|project\s+grouping|working\s+shelf|live\s+activities|crash\s+reports)$/,
        args: (m) => {
          const verb = m[0]?.toLowerCase() ?? "";
          const on = m[1] ? m[1] === "on" : verb.startsWith("enable");
          const target = (m[2] ?? "").toLowerCase().replace(/\s+/gu, "_");
          const key = target === "code_wrap" ? "codeWordBreak" : target;
          return { key, value: on };
        },
      },
    ],
    palette: [
      {
        title: "Setting: Code line wrap on",
        detail: "code",
        args: { key: "codeWordBreak", value: true },
      },
      {
        title: "Setting: Math rendering on",
        detail: "markdown",
        args: { key: "mathRenderingEnabled", value: true },
      },
      {
        title: "Setting: Tool calls zen",
        detail: "threads",
        args: { key: "toolCallVisibility", value: "zen" },
      },
      {
        title: "Setting: Tool calls show all",
        detail: "threads",
        args: { key: "toolCallVisibility", value: "showAll" },
      },
      {
        title: "Setting: Follow-up steer",
        detail: "composer",
        args: { key: "followUpBehavior", value: "steer" },
      },
      {
        title: "Setting: Follow-up queue",
        detail: "composer",
        args: { key: "followUpBehavior", value: "queue" },
      },
    ],
    run: ({ key, value, label }, env) => {
      if (!env.patchPreferences) {
        return refuse("Updating that setting is not available in this build.");
      }
      env.patchPreferences({ [key]: value } as Partial<Preferences>);
      const formatted = typeof value === "boolean" ? (value ? "on" : "off") : String(value);
      return done(`${label} set to ${formatted}.`, { key, value });
    },
  },
  get_state: {
    description:
      "Read the current Elements app settings, active theme/palette, filters, open ephemeral surface, and available actions.",
    properties: {},
    required: [],
    parse: () => ({}),
    slash: ["state", "settings-state"],
    slashArg: null,
    natural: [
      {
        pattern: /^(?:what(?:'s| is)\s+my\s+current\s+(?:theme|settings)|read\s+app\s+state)$/,
        args: () => ({}),
      },
    ],
    palette: [{ title: "Inspect app state", detail: "diagnostics", args: {} }],
    run: (_args, env) => {
      const state = buildStateSnapshot(env);
      const themeSummary = state.ephemeralPalette
        ? `previewing ${state.ephemeralPalette.name}`
        : `${state.themeId} (${state.themeAppearance})`;
      return done(
        `Theme ${themeSummary}, glass ${windowGlassLabel(state.windowGlass)}, blur ${Math.round(state.windowGlassBlurStrength * 100)}%.`,
        state,
      );
    },
  },
  set_driving_mode: {
    description:
      "Turn Eyes-Free driving mode on or off. On: voice-only screen, short spoken answers, hold-to-exit.",
    properties: { on: { type: "boolean" } },
    required: ["on"],
    parse: (raw) => {
      const on = parseSwitch(raw.on);
      return on === null ? null : { on };
    },
    slash: ["driving", "eyes-free", "eyesfree"],
    slashArg: "on",
    natural: [
      {
        pattern: /^(?:(?:turn on|start|enable|enter)\s+)?(?:driving|eyes[- ]free)(?:\s+mode)?$/,
        args: () => ({ on: true }),
      },
      {
        pattern:
          /^(?:turn off|stop|disable|exit|end|leave)\s+(?:driving|eyes[- ]free)(?:\s+mode)?$/,
        args: () => ({ on: false }),
      },
    ],
    palette: [
      { title: "Driving mode: on", detail: "eyes-free, voice only", args: { on: true } },
      { title: "Driving mode: off", detail: "back to the full screen", args: { on: false } },
    ],
    run: ({ on }, env) => {
      if (on && !Z0LIVE_ENABLED) {
        return refuse("Driving mode needs live voice, which this build does not have.");
      }
      drivingMode.set(on);
      if (on) {
        try {
          env.navigate(Z0_DESTINATIONS.call);
        } catch {
          // No call route: the mode is still on and the next call starts in it.
        }
      }
      return done(on ? "Driving mode on. I'll keep answers short." : "Driving mode off.");
    },
  },
  set_filter: {
    description:
      "Filter the Home chat feed by harness (hermes, claude, antigravity, codex), Hermes bot/profile (tek, poteto, pc, matt, director), status (working, needs_you, unread, snoozed, settled), or clear all filters.",
    properties: {
      kind: { type: "string", enum: ["harness", "bot", "status", "clear"] },
      value: { type: "string" },
    },
    required: ["value"],
    parse: (raw) => {
      const filter = parseFilterChoice(raw);
      return filter ? { filter } : null;
    },
    slash: ["filter"],
    slashArg: "value",
    natural: [
      {
        pattern: /^(?:clear|reset)\s+(?:all\s+)?filters$/,
        args: () => ({ value: "clear" }),
      },
      {
        pattern:
          /^(?:show|filter)(?:\s+only)?\s+(hermes|claude|antigravity|codex)\s+(?:chats|threads|messages)$/,
        args: (m) => ({ kind: "harness", value: m[1] }),
      },
      {
        pattern: /^(?:show|filter)(?:\s+only)?\s+(\w+)\s+(?:bot\s+)?(?:chats|threads|messages)$/,
        args: (m) => ({ kind: "bot", value: m[1] }),
      },
    ],
    palette: [
      { title: "Filter: Hermes", detail: "harness", args: { kind: "harness", value: "hermes" } },
      { title: "Filter: Claude", detail: "harness", args: { kind: "harness", value: "claude" } },
      { title: "Filter: Working", detail: "status", args: { kind: "status", value: "working" } },
      { title: "Filter: Clear all", detail: "reset", args: { value: "clear" } },
    ],
    run: ({ filter }) => {
      if (filter.kind === "clear") {
        resetHomeExtraFilters({ keepSearch: true });
        return done("Cleared all filters.");
      }
      if (filter.kind === "harness") {
        setHomeHarnessFilter(filter.value);
        return done(`Showing ${harnessDisplayLabel(filter.value)} chats.`);
      }
      if (filter.kind === "bot") {
        setHomeBotFilter(filter.value);
        return done(`Showing ${filter.value} Hermes chats.`);
      }
      setHomeStatusFilter(filter.value);
      return done(`Filtered to ${filter.value.replace("_", " ")} chats.`);
    },
  },
  search_threads: {
    description: "Search Home threads and Hermes chats for a query, or pass empty string to clear.",
    properties: { query: { type: "string" } },
    required: ["query"],
    parse: (raw) => {
      if (typeof raw.query !== "string") return null;
      return { query: raw.query.trim() };
    },
    slash: ["search"],
    slashArg: "query",
    natural: [
      {
        pattern: /^search(?:\s+threads|\s+chats)?\s+(?:for\s+)?(.+)$/,
        args: (m) => ({ query: m[1] }),
      },
    ],
    palette: [{ title: "Clear search", detail: "home", args: { query: "" } }],
    run: ({ query }) => {
      setHomeSearchQuery(query);
      return done(query ? `Searching for ${query}.` : "Cleared search.");
    },
  },
  open_filters: {
    description: "Open or close the Home Filter sheet (Device, Harness, Bot, Status, Project).",
    properties: { open: { type: "boolean" } },
    required: [],
    parse: (raw) => {
      const open = parseSwitch(raw.open);
      return open === null ? null : { open };
    },
    slash: ["filters"],
    slashArg: "open",
    natural: [
      { pattern: /^(?:open|show)\s+filters$/, args: () => ({ open: true }) },
      { pattern: /^(?:close|hide)\s+filters$/, args: () => ({ open: false }) },
    ],
    palette: [{ title: "Open filters", detail: "device, harness, bot", args: { open: true } }],
    run: ({ open }) => {
      setHomeFilterSheetOpen(open);
      return done(open ? "Filters open." : "Filters closed.");
    },
  },
  navigate: {
    description: `Go to a screen: ${DESTINATIONS.join(", ")}.`,
    properties: { to: { type: "string", enum: DESTINATIONS } },
    required: ["to"],
    parse: (raw) => {
      const to = oneOf(DESTINATIONS, raw.to);
      return to && { to };
    },
    slash: ["go"],
    slashArg: "to",
    natural: [
      {
        pattern:
          /^(?:go to|take me to|navigate to)\s+(?:the\s+)?([\w-]+)(?:\s+(?:screen|page|settings))?$/,
        args: (m) => ({ to: m[1] === "voice" ? "call" : m[1] }),
      },
    ],
    palette: DESTINATIONS.map((to) => ({ title: `Go to ${to}`, detail: "navigate", args: { to } })),
    run: ({ to }, env) => {
      try {
        if (to === "hermes") {
          setHomeHarnessFilter("hermes");
        }
        env.navigate(Z0_DESTINATIONS[to]);
        return done(`Showing ${to}.`);
      } catch {
        return refuse(`I can't show ${to} in this build.`);
      }
    },
  },
  show_brief: {
    description: `Show up to ${MAX_BRIEF_CARDS} cards (taku.feed-card/1 JSON: metric, list, chart, approval, media-diff) in the speech brief sheet beside the orb. Omit cards to reopen the last brief.`,
    properties: { cards: { type: "array", maxItems: MAX_BRIEF_CARDS, items: { type: "object" } } },
    required: [],
    parse: (raw) => {
      const cards = parseCards(raw.cards);
      return cards === null ? null : cards === undefined ? {} : { cards };
    },
    slash: ["brief"],
    slashArg: "cards",
    natural: [{ pattern: /^show (?:the )?brief$/, args: () => ({}) }],
    palette: [{ title: "Show speech brief", detail: "reopen the last call brief", args: {} }],
    run: ({ cards }) => {
      const shown = showSpeechBrief(cards);
      return shown > 0 ? done("Brief is on screen.") : refuse("There is no brief to show yet.");
    },
  },
  hide_brief: {
    description: "Close the speech brief sheet.",
    properties: {},
    required: [],
    parse: () => ({}),
    slash: ["hide-brief"],
    slashArg: null,
    natural: [{ pattern: /^(?:hide|close|dismiss) (?:the )?brief$/, args: () => ({}) }],
    palette: [{ title: "Hide speech brief", detail: "close the sheet", args: {} }],
    run: () => {
      hideSpeechBrief();
      return done("Brief closed.");
    },
  },
  show_surface: {
    description:
      "Mount an ephemeral interactive HTML+CSS+JS control overlay on screen (floating, sheet, or dock) with the live `window.elements` app-control bridge (`window.elements.call(action, args)`, `window.elements.getState()`). Use this to ephemerally create any interactive button, theme cycler, auto-slideshow, dial, timer, or control panel on demand.",
    properties: {
      title: { type: "string" },
      html: { type: "string" },
      height: { type: "number", minimum: 72, maximum: 540 },
      placement: { type: "string", enum: ["floating", "sheet", "dock"] },
    },
    required: ["html"],
    parse: (raw) => {
      const source = raw.surface ?? raw;
      return parseShowEphemeralSurfaceInput(source);
    },
    slash: ["surface"],
    slashArg: "surface",
    natural: [],
    palette: [
      {
        title: "Ephemeral surface: Quick theme toggle",
        detail: "ephemeral ui",
        args: {
          title: "Quick toggle",
          height: 112,
          placement: "floating",
          html: "<!doctype html><body style='display:flex;gap:8px;align-items:center'><button style='flex:1;min-height:44px;border-radius:12px;border:1px solid var(--border);background:var(--primary);color:var(--primary-foreground);font-weight:600' onclick='window.elements.call(\"set_theme\",{mode:\"dark\"})'>Dark</button><button style='flex:1;min-height:44px;border-radius:12px;border:1px solid var(--border);background:var(--secondary);color:var(--secondary-foreground);font-weight:600' onclick='window.elements.call(\"set_theme\",{mode:\"light\"})'>Light</button></body>",
        },
      },
    ],
    run: (input) => {
      const surface = showEphemeralSurface(input);
      return done(`${surface.title} is on screen.`, {
        id: surface.id,
        title: surface.title,
        placement: surface.placement,
        height: surface.height,
      });
    },
  },
  dismiss_surface: {
    description:
      "Dismiss the active ephemeral control overlay. Pass `restorePalette: true` to also revert any unsaved ephemeral theme preview.",
    properties: {
      restorePalette: { type: "boolean" },
    },
    required: [],
    parse: (raw) => {
      if (raw.restorePalette === undefined || raw.restorePalette === "") {
        return { restorePalette: false };
      }
      const parsed = parseStrictBool(raw.restorePalette);
      return parsed === null ? null : { restorePalette: parsed };
    },
    slash: ["dismiss-surface", "hide-surface"],
    slashArg: "restorePalette",
    natural: [
      {
        pattern:
          /^(?:hide|close|dismiss)\s+(?:the\s+)?(?:ephemeral\s+)?(?:surface|overlay|widget|control)$/,
        args: () => ({ restorePalette: false }),
      },
    ],
    palette: [
      {
        title: "Dismiss ephemeral overlay",
        detail: "ephemeral ui",
        args: { restorePalette: false },
      },
    ],
    run: ({ restorePalette }) => {
      const closed = dismissEphemeralSurface();
      if (restorePalette) clearEphemeralPalette();
      return closed
        ? done(restorePalette ? "Overlay closed and theme restored." : "Overlay closed.")
        : done(restorePalette ? "Theme restored." : "No overlay is open.");
    },
  },
};

export const Z0_ACTION_IDS = Object.keys(Z0_ACTIONS) as ReadonlyArray<Z0ActionId>;
export const isZ0ActionId = (value: unknown): value is Z0ActionId =>
  typeof value === "string" && Object.hasOwn(Z0_ACTIONS, value);

let registeredEnv: Z0ActionEnv | null = null;
const stateListeners = new Set<() => void>();

/** Notifies bridge subscribers (`window.elements.onState`) that host state changed. */
export function notifyZ0ActionStateChanged(): void {
  for (const listener of stateListeners) listener();
}

export function subscribeZ0ActionState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** Reads the current app state snapshot when a host is mounted; null before mount. */
export function getZ0AppState(): Z0AppStateSnapshot | null {
  return registeredEnv ? buildStateSnapshot(registeredEnv) : null;
}

/** The mounted host registers the live setters; returns the unregister. */
export function registerZ0ActionEnv(env: Z0ActionEnv): () => void {
  registeredEnv = env;
  notifyZ0ActionStateChanged();
  return () => {
    if (registeredEnv === env) registeredEnv = null;
  };
}

/** The single entry for Click, Text, Voice and Ephemeral UI. Never throws: a bad argument is a spoken refusal. */
export function runZ0Action(id: Z0ActionId, raw: Raw): Z0ActionResult {
  if (!registeredEnv) return refuse("The app is not ready for that yet.");
  const spec = Z0_ACTIONS[id] as Z0ActionSpec<unknown>;
  const args = spec.parse(raw);
  if (args === null) return refuse("I didn't catch a valid value for that.");
  try {
    const result = spec.run(args, registeredEnv);
    if (result.ok) notifyZ0ActionStateChanged();
    return result;
  } catch {
    return refuse("That didn't work.");
  }
}
