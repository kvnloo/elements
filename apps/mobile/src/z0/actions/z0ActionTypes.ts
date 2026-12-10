import type { MobileFontId, MobileMonoFontId } from "../../lib/fontFamilies";
import type { MobileThemeId } from "../../lib/mobileTheme";
import type { Preferences } from "../../persistence/mobile-preferences";
import type { getHomeExtraFilters, HomeStatusFilter } from "../filters/homeFilterStore";
import type { ElementalMaterial, WindowGlassMode } from "../glass/windowGlass";
import type { EphemeralPalette } from "./ephemeralPalette";
import type { ShowEphemeralSurfaceInput } from "./ephemeralSurface";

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

export type ThemeChoice =
  | { readonly kind: "scheme"; readonly mode: Z0ThemeMode }
  | { readonly kind: "palette"; readonly themeId: MobileThemeId; readonly label: string };

export type FilterChoice =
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

export interface Z0ActionArgs {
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

export type Raw = Record<string, unknown>;

export interface Z0ActionSpec<A> {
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

export const Z0_ACTION_IDS = [
  "set_theme",
  "apply_palette",
  "save_palette",
  "reset_palette",
  "set_glass",
  "set_blur",
  "set_glass_material",
  "set_glass_intensity",
  "set_font",
  "set_setting",
  "get_state",
  "set_driving_mode",
  "set_filter",
  "search_threads",
  "open_filters",
  "navigate",
  "show_brief",
  "hide_brief",
  "show_surface",
  "dismiss_surface",
] as const satisfies ReadonlyArray<Z0ActionId>;
export type Z0ActionSpecs = { readonly [K in Z0ActionId]: Z0ActionSpec<Z0ActionArgs[K]> };
type MissingActionId = Exclude<Z0ActionId, (typeof Z0_ACTION_IDS)[number]>;
export const Z0_ACTION_IDS_COMPLETE: [MissingActionId] extends [never] ? true : never = true;
