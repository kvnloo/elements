/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; spoken and toast copy is English-only. */
import { MOBILE_THEME_IDS, MOBILE_THEME_OPTIONS, type MobileThemeId } from "../../lib/mobileTheme";
import {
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
  normalizeWindowGlassBlurStrength,
  parseWindowGlassMode,
  WINDOW_GLASS_LABELS,
  WINDOW_GLASS_MODES,
  windowGlassLabel,
} from "../glass/windowGlass";
import type { WindowGlassMode } from "../glass/windowGlass";
import { Z0LIVE_ENABLED } from "../flag";
import { drivingMode } from "./drivingMode";
import { hideSpeechBrief, MAX_BRIEF_CARDS, showSpeechBrief } from "./speechBrief";

/**
 * One typed registry behind three surfaces. Click (touch, press-menus, command palette), Text
 * (`/cmd` or a short natural phrase) and Voice (realtime tool calls) all resolve to
 * `runZ0Action`, so every setting/filter/mode stays 100% in sync across touch, text, and voice.
 * `z0Action.test.ts` enforces 3-way parity and canonical UI label round-trips.
 */

export type Z0ThemeMode = "light" | "dark" | "system";

export const Z0_DESTINATIONS = {
  home: "/",
  settings: "/settings",
  appearance: "/settings/appearance",
  hermes: "/",
  call: "/z0/call",
  cards: "/z0/cards",
} as const;
export type Z0Destination = keyof typeof Z0_DESTINATIONS;

type ThemeChoice =
  | { readonly kind: "scheme"; readonly mode: Z0ThemeMode }
  | { readonly kind: "palette"; readonly themeId: MobileThemeId; readonly label: string };

type FilterChoice =
  | { readonly kind: "clear" }
  | { readonly kind: "harness"; readonly value: string }
  | { readonly kind: "bot"; readonly value: string }
  | { readonly kind: "status"; readonly value: HomeStatusFilter };

interface Z0ActionArgs {
  set_theme: { readonly choice: ThemeChoice };
  set_glass: { readonly mode: WindowGlassMode };
  set_blur: { readonly strength: number };
  set_driving_mode: { readonly on: boolean };
  set_filter: { readonly filter: FilterChoice };
  search_threads: { readonly query: string };
  open_filters: { readonly open: boolean };
  navigate: { readonly to: Z0Destination };
  show_brief: { readonly cards?: ReadonlyArray<unknown> };
  hide_brief: Record<string, never>;
}
export type Z0ActionId = keyof Z0ActionArgs;

export interface Z0ActionResult {
  readonly ok: boolean;
  /** One short sentence, safe to read aloud. Voice speaks it; Text and Click show it as a toast. */
  readonly say: string;
}

/** Everything an action does to the app that is not plain store state. Registered by `Z0ActionHost`. */
export interface Z0ActionEnv {
  setThemeMode(mode: Z0ThemeMode): void;
  setThemeId?(themeId: MobileThemeId): void;
  setWindowGlass(mode: WindowGlassMode): void;
  setBlurStrength(strength: number): void;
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

const done = (say: string): Z0ActionResult => ({ ok: true, say });
const refuse = (say: string): Z0ActionResult => ({ ok: false, say });

const oneOf = <T extends string>(options: ReadonlyArray<T>, value: unknown): T | null => {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return options.find((option) => option === word) ?? null;
};

const SCHEMES: ReadonlyArray<Z0ThemeMode> = ["light", "dark", "system"];
const DESTINATIONS = Object.keys(Z0_DESTINATIONS) as ReadonlyArray<Z0Destination>;
const STATUS_IDS = HOME_STATUS_FILTERS.map((s) => s.id);
const GLASS_ACCEPTED_ENUM = [
  ...WINDOW_GLASS_MODES,
  ...Object.values(WINDOW_GLASS_LABELS).map((label) => label.toLowerCase()),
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

/** 0..1, or a percent when above 1 ("blur 60" and 0.6 are the same ask). Snapped like the Settings slider. */
function parseStrength(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value.replace("%", "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return null;
  return normalizeWindowGlassBlurStrength(n > 1 ? n / 100 : n);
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
      env.setThemeId(choice.themeId);
      return done(`Switched to ${choice.label} theme.`);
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
        pattern: /^(?:go to|take me to|navigate to)\s+(?:the\s+)?(\w+)(?:\s+(?:screen|page))?$/,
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
};

export const Z0_ACTION_IDS = Object.keys(Z0_ACTIONS) as ReadonlyArray<Z0ActionId>;
export const isZ0ActionId = (value: unknown): value is Z0ActionId =>
  typeof value === "string" && Object.hasOwn(Z0_ACTIONS, value);

let registeredEnv: Z0ActionEnv | null = null;

/** The mounted host registers the live setters; returns the unregister. */
export function registerZ0ActionEnv(env: Z0ActionEnv): () => void {
  registeredEnv = env;
  return () => {
    if (registeredEnv === env) registeredEnv = null;
  };
}

/** The single entry for Click, Text and Voice. Never throws: a bad argument is a spoken refusal. */
export function runZ0Action(id: Z0ActionId, raw: Raw): Z0ActionResult {
  if (!registeredEnv) return refuse("The app is not ready for that yet.");
  const spec = Z0_ACTIONS[id] as Z0ActionSpec<unknown>;
  const args = spec.parse(raw);
  if (args === null) return refuse("I didn't catch a valid value for that.");
  try {
    return spec.run(args, registeredEnv);
  } catch {
    return refuse("That didn't work.");
  }
}
