/* oxlint-disable t3code/no-untranslated-copy -- voice tool schema descriptions sent to the LLM, not UI copy. */
import { drivingMode } from "./drivingMode";

export type Z0ThemeMode = "light" | "dark" | "system";

export const Z0_DESTINATIONS = {
  home: "Home",
  settings: "Settings",
  appearance: "SettingsAppearance",
  voice: "SettingsVoice",
  environments: "SettingsEnvironments",
  usage: "SettingsUsage",
  call: "Z0Call",
} as const;
export type Z0Destination = keyof typeof Z0_DESTINATIONS;
export type Z0DestinationRoute = (typeof Z0_DESTINATIONS)[Z0Destination];

export interface Z0ActionArgs {
  set_driving_mode: { readonly on: boolean };
  set_theme: { readonly mode: Z0ThemeMode };
  navigate: { readonly to: Z0Destination };
}
export type Z0ActionId = keyof Z0ActionArgs;

export const Z0_ACTION_IDS = [
  "set_driving_mode",
  "set_theme",
  "navigate",
] as const satisfies ReadonlyArray<Z0ActionId>;

export interface Z0ActionResult {
  readonly ok: boolean;
  readonly say: string;
}

export interface Z0ActionEnv {
  setThemeMode(mode: Z0ThemeMode): void;
  navigate(routeName: Z0DestinationRoute): void;
}

type Raw = Record<string, unknown>;

interface Z0ActionSpec<A> {
  readonly description: string;
  readonly properties: Record<string, unknown>;
  readonly required: ReadonlyArray<string>;
  parse(raw: Raw): A | null;
  run(args: A, env: Z0ActionEnv): Z0ActionResult;
}

type Z0ActionSpecs = { readonly [K in Z0ActionId]: Z0ActionSpec<Z0ActionArgs[K]> };

const SCHEMES: ReadonlyArray<Z0ThemeMode> = ["light", "dark", "system"];
const DESTINATIONS = Object.keys(Z0_DESTINATIONS) as ReadonlyArray<Z0Destination>;

function oneOf<T extends string>(options: ReadonlyArray<T>, value: unknown): T | null {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  return options.find((option) => option.toLowerCase() === word) ?? null;
}

function parseSwitch(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["on", "true", "yes", "start", "enable"].includes(word)) return true;
  if (["off", "false", "no", "stop", "disable"].includes(word)) return false;
  return null;
}

export const Z0_ACTIONS: Z0ActionSpecs = {
  set_driving_mode: {
    description:
      "Turn eyes-free driving mode on or off. When on, the screen shows large voice controls and spoken replies stay brief.",
    properties: {
      on: { type: "boolean", description: "True to enable driving mode, false to exit." },
    },
    required: ["on"],
    parse(raw) {
      const on = parseSwitch(raw.on);
      return on === null ? null : { on };
    },
    run({ on }) {
      drivingMode.set(on);
      return { ok: true, say: on ? "Driving mode is on." : "Driving mode is off." };
    },
  },
  set_theme: {
    description: "Switch the app appearance between light, dark, or system.",
    properties: {
      mode: { type: "string", enum: [...SCHEMES] },
    },
    required: ["mode"],
    parse(raw) {
      const mode = oneOf(SCHEMES, raw.mode);
      return mode ? { mode } : null;
    },
    run({ mode }, env) {
      env.setThemeMode(mode);
      return { ok: true, say: `Switched theme to ${mode}.` };
    },
  },
  navigate: {
    description: "Open a core screen in the app.",
    properties: {
      to: { type: "string", enum: [...DESTINATIONS] },
    },
    required: ["to"],
    parse(raw) {
      const to = oneOf(DESTINATIONS, raw.to);
      return to ? { to } : null;
    },
    run({ to }, env) {
      env.navigate(Z0_DESTINATIONS[to]);
      return { ok: true, say: `Opened ${to}.` };
    },
  },
};

export const isZ0ActionId = (value: unknown): value is Z0ActionId =>
  typeof value === "string" && Object.hasOwn(Z0_ACTIONS, value);

let registeredEnv: Z0ActionEnv | null = null;

export function registerZ0ActionEnv(env: Z0ActionEnv): () => void {
  registeredEnv = env;
  return () => {
    if (registeredEnv === env) registeredEnv = null;
  };
}

export function runZ0Action(id: Z0ActionId, raw: Raw): Z0ActionResult {
  if (!registeredEnv) return { ok: false, say: "The app is not ready for that yet." };
  const spec = Z0_ACTIONS[id] as Z0ActionSpec<unknown>;
  const args = spec.parse(raw);
  if (args === null) return { ok: false, say: "I didn't catch a valid value for that." };
  try {
    return spec.run(args, registeredEnv);
  } catch {
    return { ok: false, say: "That didn't work." };
  }
}
