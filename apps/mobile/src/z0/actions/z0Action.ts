/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; spoken and toast copy is English-only. */
import { normalizeWindowGlassBlurStrength, WINDOW_GLASS_MODES } from "../glass/windowGlass";
import type { WindowGlassMode } from "../glass/windowGlass";
import { Z0LIVE_ENABLED } from "../flag";
import { drivingMode } from "./drivingMode";
import { hideSpeechBrief, MAX_BRIEF_CARDS, showSpeechBrief } from "./speechBrief";

/**
 * One typed registry behind three surfaces. Click (command palette, call-screen controls), Text
 * (`/cmd` or a short natural phrase) and Voice (realtime tool calls) all resolve to
 * `runZ0Action`, so a setting can never be reachable from one surface and missing from another.
 * `z0Action.test.ts` fails when an action lacks any surface.
 */

export type Z0ThemeMode = "light" | "dark" | "system";

export const Z0_DESTINATIONS = {
  home: "/",
  settings: "/settings",
  appearance: "/settings/appearance",
  hermes: "/z0/hermes",
  call: "/z0/call",
  cards: "/z0/cards",
} as const;
export type Z0Destination = keyof typeof Z0_DESTINATIONS;

interface Z0ActionArgs {
  set_theme: { mode: Z0ThemeMode };
  set_glass: { mode: WindowGlassMode };
  set_blur: { strength: number };
  set_driving_mode: { on: boolean };
  navigate: { to: Z0Destination };
  show_brief: { cards?: ReadonlyArray<unknown> };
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

const THEMES: ReadonlyArray<Z0ThemeMode> = ["light", "dark", "system"];
const DESTINATIONS = Object.keys(Z0_DESTINATIONS) as ReadonlyArray<Z0Destination>;

/** "on", "off", true, false, or nothing (a bare `/driving` means on). */
function parseSwitch(value: unknown): boolean | null {
  if (value === undefined || value === "") return true;
  if (typeof value === "boolean") return value;
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["on", "true", "yes", "start", "enable"].includes(word)) return true;
  if (["off", "false", "no", "stop", "disable"].includes(word)) return false;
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
    description: "Switch the app between light, dark and system theme.",
    properties: { mode: { type: "string", enum: THEMES } },
    required: ["mode"],
    parse: (raw) => {
      const mode = oneOf(THEMES, raw.mode);
      return mode && { mode };
    },
    slash: ["theme"],
    slashArg: "mode",
    natural: [
      {
        pattern:
          /^(?:(?:turn on|switch to|use|enable|set)\s+)?(?:the\s+)?(dark|light|system)\s+(?:mode|theme)$/,
        args: (m) => ({ mode: m[1] }),
      },
    ],
    palette: THEMES.map((mode) => ({
      title: `Theme: ${mode}`,
      detail: "appearance",
      args: { mode },
    })),
    run: ({ mode }, env) => {
      env.setThemeMode(mode);
      return done(mode === "system" ? "Following the system theme." : `Switched to ${mode} mode.`);
    },
  },
  set_glass: {
    description: "Set the window glass mode (off, clear, frosted, milk, smoke or prism).",
    properties: { mode: { type: "string", enum: WINDOW_GLASS_MODES } },
    required: ["mode"],
    parse: (raw) => {
      const mode = oneOf(WINDOW_GLASS_MODES, raw.mode);
      return mode && { mode };
    },
    slash: ["glass"],
    slashArg: "mode",
    natural: [
      {
        pattern: /^(?:(?:set|use)\s+)?glass(?:\s+mode)?\s+(?:to\s+)?(\w+)$/,
        args: (m) => ({ mode: m[1] }),
      },
      { pattern: /^(clear|frosted|milk|smoke|prism)\s+glass$/, args: (m) => ({ mode: m[1] }) },
    ],
    palette: WINDOW_GLASS_MODES.map((mode) => ({
      title: `Glass: ${mode}`,
      detail: "appearance",
      args: { mode },
    })),
    run: ({ mode }, env) => {
      env.setWindowGlass(mode);
      return done(mode === "off" ? "Glass is off." : `Glass set to ${mode}.`);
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
      "Turn Eyes-Free driving mode on or off. On: voice-only screen, short spoken answers, nothing visual-only.",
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
