/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; spoken and toast copy is English-only. */
import type { Preferences } from "../../persistence/mobile-preferences";
import {
  harnessDisplayLabel,
  resetHomeExtraFilters,
  setHomeBotFilter,
  setHomeFilterSheetOpen,
  setHomeHarnessFilter,
  setHomeSearchQuery,
  setHomeStatusFilter,
} from "../filters/homeFilterStore";
import { Z0LIVE_ENABLED } from "../flag";
import { windowGlassLabel } from "../glass/windowGlass";
import { drivingMode } from "./drivingMode";
import { clearEphemeralPalette } from "./ephemeralPalette";
import {
  dismissEphemeralSurface,
  parseShowEphemeralSurfaceInput,
  showEphemeralSurface,
} from "./ephemeralSurface";
import { hideSpeechBrief, MAX_BRIEF_CARDS, showSpeechBrief } from "./speechBrief";
import {
  DESTINATIONS,
  done,
  oneOf,
  parseCards,
  parseFilterChoice,
  parseSettingChange,
  parseStrictBool,
  parseSwitch,
  refuse,
} from "./z0ActionParse";
import { buildStateSnapshot } from "./z0ActionState";
import { Z0_DESTINATIONS, Z0_SETTING_KEYS, type Z0ActionSpecs } from "./z0ActionTypes";
export const APP_ACTIONS: Pick<
  Z0ActionSpecs,
  | "set_setting"
  | "get_state"
  | "set_driving_mode"
  | "set_filter"
  | "search_threads"
  | "open_filters"
  | "navigate"
  | "show_brief"
  | "hide_brief"
  | "show_surface"
  | "dismiss_surface"
> = {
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
