import type { SidebarProjectGroupingMode } from "@t3tools/contracts";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";

import type { AndroidNavigationStyle } from "../../lib/androidNavigationStyle";
import type { ComposerEnterBehavior } from "../../lib/composerEnterBehavior";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { MobileFontId, MobileMonoFontId } from "../../lib/fontFamilies";
import { MOBILE_THEME_OPTIONS, type MobileThemeId } from "../../lib/mobileTheme";
import { HOME_STATUS_FILTERS, normalizeHarnessId } from "../filters/homeFilterStore";
import {
  normalizeWindowGlassBlurStrength,
  normalizeWindowGlassIntensity,
  WINDOW_GLASS_LABELS,
  WINDOW_GLASS_MODES,
} from "../glass/windowGlass";
import {
  Z0_DESTINATIONS,
  Z0_SETTING_KEYS,
  type FilterChoice,
  type Raw,
  type ThemeChoice,
  type Z0ActionResult,
  type Z0Destination,
  type Z0FontChange,
  type Z0SettingChange,
  type Z0SettingKey,
  type Z0ThemeMode,
} from "./z0ActionTypes";

export const done = (say: string, data?: unknown): Z0ActionResult =>
  data === undefined ? { ok: true, say } : { ok: true, say, data };
export const refuse = (say: string): Z0ActionResult => ({ ok: false, say });

export const oneOf = <T extends string>(options: ReadonlyArray<T>, value: unknown): T | null => {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return options.find((option) => option.toLowerCase() === word) ?? null;
};

export const SCHEMES: ReadonlyArray<Z0ThemeMode> = ["light", "dark", "system"];
export const DESTINATIONS = Object.keys(Z0_DESTINATIONS) as ReadonlyArray<Z0Destination>;
export const STATUS_IDS = HOME_STATUS_FILTERS.map((s) => s.id);
export const GLASS_ACCEPTED_ENUM = [
  ...WINDOW_GLASS_MODES,
  ...Object.values(WINDOW_GLASS_LABELS).map((label) => label.toLowerCase()),
];
export const FONT_IDS: ReadonlyArray<MobileFontId> = ["system", "dm-sans"];
export const MONO_FONT_IDS: ReadonlyArray<MobileMonoFontId> = ["system", "meslo"];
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

export function parseThemeChoice(raw: Raw): ThemeChoice | null {
  const value = raw.mode ?? raw.theme ?? raw.name;
  if (typeof value !== "string") return null;
  const word = value.trim().toLowerCase();
  const scheme = oneOf(SCHEMES, word);
  if (scheme) return { kind: "scheme", mode: scheme };
  const palette = THEME_PALETTE_ALIASES.get(word);
  if (palette) return { kind: "palette", themeId: palette.id, label: palette.label };
  return null;
}

export function parseFilterChoice(raw: Raw): FilterChoice | null {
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
export function parseSwitch(value: unknown): boolean | null {
  if (value === undefined || value === "") return true;
  if (typeof value === "boolean") return value;
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["on", "true", "yes", "start", "enable", "open"].includes(word)) return true;
  if (["off", "false", "no", "stop", "disable", "close"].includes(word)) return false;
  return null;
}

/** Strict boolean parse (requires an explicit value). */
export function parseStrictBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return null;
  const word = value.trim().toLowerCase();
  if (["on", "true", "yes", "enable", "enabled", "1"].includes(word)) return true;
  if (["off", "false", "no", "disable", "disabled", "0"].includes(word)) return false;
  return null;
}

/** 0..1, or a percent when above 1 ("blur 60" and 0.6 are the same ask). Snapped like the Settings slider. */
export function parseStrength(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value.replace("%", "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return null;
  return normalizeWindowGlassBlurStrength(n > 1 ? n / 100 : n);
}

/** 0.15..1, or percent 15..100. */
export function parseIntensity(value: unknown): number | null {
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

export function parseFontChange(raw: Raw): Z0FontChange | null {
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

export function parseSettingChange(raw: Raw): Z0SettingChange | null {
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
export function parseCards(value: unknown): ReadonlyArray<unknown> | undefined | null {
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
