import {
  createContext,
  startTransition,
  use,
  useCallback,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState, Appearance, Platform, StyleSheet, View, useColorScheme } from "react-native";
import { useReduceMotionEnabled } from "../../../lib/appState";
import { rootNavigationRef } from "../../../lib/rootNavigation";

import { manufacturer } from "expo-device";
import {
  resolveAndroidNavigationStyle,
  type AndroidNavigationStyle,
} from "../../../lib/androidNavigationStyle";

import { useAtomValue } from "@effect/atom-react";
import { Atom, AsyncResult } from "effect/reactivity";

import { ScopedTheme, ScopedVariables, Uniwind } from "uniwind";

import {
  resolveAppearance,
  resolveAppearancePreferences,
  type ResolvedAppearance,
} from "../../../lib/appearancePreferences";
import {
  MOBILE_FONT_FAMILIES,
  MOBILE_MONO_FONT_FAMILIES,
  resolveMobileFontId,
  resolveMobileMonoFontId,
  type MobileFontFamilies,
  type MobileFontId,
  type MobileMonoFontId,
} from "../../../lib/fontFamilies";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { Preferences } from "../../../persistence/mobile-preferences";
import {
  isSystemColorsAvailable,
  readSystemColorPalettes,
  type MaterialYouPalettes,
} from "../../../lib/materialYouPalette";
import { materialYouPaletteToMobileThemeVariables } from "../../../lib/materialYouTheme";
import {
  desktopColorsToJson,
  desktopColorsToPalette,
  paletteAppearance,
} from "../../../z0/glass/desktopColors";
import {
  clearEphemeralPalette,
  ephemeralPaletteStore,
  type EphemeralPalette,
} from "../../../z0/actions/ephemeralPalette";
import { resolveGlassSource } from "../../../z0/glass/pywalSource";
import { TIER_BLUR_SCALE, useGlassTier } from "../../../z0/glass/useGlassTier";
import {
  applyElementsBrandAccent,
  DEFAULT_WINDOW_GLASS_INTENSITY,
  DEFAULT_WINDOW_GLASS_BLUR_STRENGTH,
  normalizeElementalMaterial,
  normalizeWindowGlassIntensity,
  blurStrengthToDp,
  normalizeWindowGlassBlurStrength,
  normalizeWindowGlassMode,
  resolveReadableTheme,
  resolveWindowGlassPlan,
  type ElementalMaterial,
  type ReadableTheme,
  type WindowGlassMode,
  type WindowGlassPlan,
} from "../../../z0/glass/windowGlass";
import { Z0LIVE_ENABLED } from "../../../z0/flag";
import {
  extractColorsFromImageUri,
  extractWallpaperColors,
  isWindowGlassAvailable,
  peekWallpaperColors,
  readDesktopColorsJson,
  saveDesktopColors,
  setWindowGlass as applyNativeWindowGlass,
  readBackdropPhotoUri,
  subscribeBackdropPhotoUri,
  subscribeDesktopColors,
  subscribeWallpaperColors,
} from "../../../z0/glass/native-window-glass";
import {
  createWallpaperEventController,
  createWallpaperPaletteTracker,
  wallpaperPaletteSetToPalettes,
  type WallpaperPaletteRecord,
} from "../../../z0/glass/wallpaperPalette";
import { Z0LiquidGlassView } from "../../../z0/glass/Z0LiquidGlassView";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import { DEFAULT_MOBILE_THEME_ID, type MobileThemeVariables } from "../../../lib/mobileTheme";
import {
  createMobileThemePairPatch,
  createMobileThemeSelectionPatch,
  isMobilePaletteThemeId,
  normalizeMobileThemeMode,
  type MobilePaletteThemeId,
  resolveMobileThemeIds,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../lib/mobileTheme";
import {
  createMobileThemeRuntimeOperations,
  getMobileUniwindThemeName,
  type MobileThemeRuntimeState,
} from "../../../lib/mobileThemeRuntime";

interface AppearancePreferencesContextValue {
  readonly appearance: ResolvedAppearance;
  readonly themeId: MobileThemeId;
  readonly themeIds: MobileThemeIds;
  readonly themeMode: MobileThemeMode;
  readonly androidNavigationStyle: AndroidNavigationStyle;
  readonly setAndroidNavigationStyle: (value: AndroidNavigationStyle) => void;
  readonly themeAppearance: MobileThemeAppearance;
  readonly systemColorsAvailable: boolean;
  readonly systemColorsActive: boolean;
  readonly themeVariables: MobileThemeVariables;
  readonly themeVariablesByAppearance: Readonly<
    Record<MobileThemeAppearance, MobileThemeVariables>
  >;
  readonly systemColorPalettes: ReturnType<typeof readSystemColorPalettes>;
  /** Palette pushed from the desktop's dotfiles; null until one arrives. */
  readonly desktopColorPalettes: MaterialYouPalettes | null;
  /** Paired light/dark palette generated from the wallpaper seed (or its honest fallback). */
  readonly wallpaperPalettes: MaterialYouPalettes;
  /** Where the wallpaper seed came from, when, and the glass it is painted under. */
  readonly wallpaperPaletteRecord: WallpaperPaletteRecord;
  /** In-memory live theme preview from voice or ephemeral UI; null when inactive. */
  readonly ephemeralPalette: EphemeralPalette | null;
  /** Commits the active ephemeral palette to persisted desktop colors. */
  readonly persistEphemeralPalette: () => boolean;
  /** A runtime palette (Material You, Desktop, or ephemeral preview) is painting the app. */
  readonly paletteThemeActive: boolean;
  readonly windowGlassAvailable: boolean;
  readonly windowGlass: WindowGlassMode;
  readonly windowGlassMaterial: ElementalMaterial;
  readonly windowGlassIntensity: number;
  readonly windowGlassBlurStrength: number;
  readonly windowGlassBlurSupported: boolean;
  /** Pane opacity of the active glass plan; null for a solid window. */
  readonly windowGlassPane: number | null;
  /** The tint painted over the wallpaper at the root; undefined for a solid window. */
  readonly glassRootColor: string | undefined;
  /** Local scrim for text drawn straight on the clear scene; undefined for a solid window. */
  readonly glassTextScrim: string | undefined;
  readonly setWindowGlass: (value: WindowGlassMode) => void;
  readonly setWindowGlassMaterial: (value: ElementalMaterial) => void;
  readonly setWindowGlassIntensity: (value: number) => void;
  readonly setWindowGlassBlurStrength: (value: number) => void;
  readonly applyDesktopColorsJson: (json: string) => boolean;
  readonly extractSystemWallpaperColors: () => Promise<boolean>;
  readonly extractImageWallpaperColors: (uri: string) => Promise<boolean>;
  readonly isReady: boolean;
  readonly setThemeIdForAppearance: (
    appearance: MobileThemeAppearance,
    value: MobileThemeId,
  ) => void;
  readonly setThemeIdForBothAppearances: (value: MobileThemeId) => void;
  readonly setThemeMode: (value: MobileThemeMode) => void;
  readonly setBaseFontSize: (value: number) => void;
  readonly fontId: MobileFontId;
  readonly fontFamilies: MobileFontFamilies;
  readonly setFontId: (value: MobileFontId) => void;
  readonly monoFontId: MobileMonoFontId;
  readonly monoFontFamily: string;
  readonly setMonoFontId: (value: MobileMonoFontId) => void;
  readonly setTerminalFontSize: (value: number | null) => void;
  readonly setCodeFontSize: (value: number | null) => void;
  readonly setCodeWordBreak: (value: boolean) => void;
  readonly mathRenderingEnabled: boolean;
  readonly matchMyScreenOptIn: boolean;
  readonly setMatchMyScreenOptIn: (value: boolean) => void;
  readonly setMathRenderingEnabled: (value: boolean) => void;
}

const AppearancePreferencesContext = createContext<AppearancePreferencesContextValue | null>(null);

function storedPreferencesOf<E>(result: AsyncResult.AsyncResult<Preferences, E>) {
  return AsyncResult.isSuccess(result) ? result.value : null;
}

/**
 * Material You palettes follow the system wallpaper, which can change while the
 * app is in the background.
 */
const systemColorPalettesAtom = Atom.make((get): MaterialYouPalettes | null => {
  const initial = readSystemColorPalettes();
  if (!isSystemColorsAvailable) return initial;
  let current = initial;
  const refresh = () => {
    const next = readSystemColorPalettes();
    if (JSON.stringify(current) === JSON.stringify(next)) return;
    current = next;
    get.setSelf(next);
  };
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  const focusSubscription = AppState.addEventListener("focus", refresh);
  get.addFinalizer(() => {
    subscription.remove();
    focusSubscription.remove();
  });
  return initial;
}).pipe(Atom.withLabel("mobile:system-color-palettes"));

function seedsFromColorsJson(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== "object" || parsed === null) return [];
    const record = parsed as Record<string, unknown>;
    return ["primary", "secondary", "tertiary"].flatMap((key) => {
      const value = record[key];
      return typeof value === "string" && /^#[\da-f]{6}$/iu.test(value) ? [value] : [];
    });
  } catch {
    return [];
  }
}

/** Desktop colors arrive by broadcast from the computer and persist natively across restarts. */
const desktopColorPalettesAtom = Atom.make((get): MaterialYouPalettes | null => {
  // 5-step Pywal resolution; a black seed (Wallpaper Engine) can never win a step.
  const prefs = storedPreferencesOf(get(mobilePreferencesAtom));
  const read = (json: string | null) =>
    resolveGlassSource({
      desktopJson: json,
      oneUiPrimary: readSystemColorPalettes()?.dark.primary ?? null,
      matchMyScreenOptIn: prefs?.matchMyScreenOptIn === true,
      matchMyScreen: prefs?.matchMyScreenColors ?? null,
    }).palettes;
  const unsubscribe = subscribeDesktopColors((json) => get.setSelf(read(json)));
  get.addFinalizer(unsubscribe);
  return read(readDesktopColorsJson());
}).pipe(Atom.withLabel("mobile:desktop-color-palettes"));

/**
 * Wallpaper seed provenance. OS wallpaper-color events carry the peek payload and are consumed
 * directly; only resume/focus polling is throttled (one native read per WALLPAPER_REFRESH_MIN_MS,
 * with a trailing read). Every Android sample takes a generation token, so a late peek can never
 * overwrite a newer event. Wallpaper events never touch a manually picked image.
 */
const wallpaperPaletteRecordAtom = Atom.make((get): WallpaperPaletteRecord => {
  const tracker = createWallpaperPaletteTracker(Date.now());
  tracker.systemAccent(readSystemColorPalettes()?.dark.primary ?? null, Date.now());
  const initial = tracker.savedColors(readDesktopColorsJson(), Date.now());
  let disposed = false;
  const controller = createWallpaperEventController({
    tracker,
    peek: peekWallpaperColors,
    publish: (record) => {
      if (!disposed) get.setSelf(record);
    },
    now: Date.now,
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
  const onResume = () => {
    if (disposed) return;
    tracker.systemAccent(readSystemColorPalettes()?.dark.primary ?? null, Date.now());
    controller.poll();
  };
  const unsubscribeWallpaper = subscribeWallpaperColors(controller.wallpaperEvent);
  const unsubscribeDesktop = subscribeDesktopColors(controller.desktopEvent);
  const change = AppState.addEventListener("change", (state) => {
    if (state === "active") onResume();
  });
  const focus = AppState.addEventListener("focus", onResume);
  controller.peekNow();
  get.addFinalizer(() => {
    disposed = true;
    controller.dispose();
    for (const teardown of [
      unsubscribeWallpaper,
      unsubscribeDesktop,
      () => change.remove(),
      () => focus.remove(),
    ]) {
      try {
        teardown();
      } catch {
        // One failing native teardown must not leak the rest.
      }
    }
  });
  return initial;
}).pipe(Atom.withLabel("mobile:wallpaper-palette-record"));

/** Whether the window can blur the wallpaper; known after the first native apply. */
const windowGlassBlurSupportedAtom = Atom.make(false).pipe(
  Atom.withLabel("mobile:window-glass-blur-supported"),
);

const windowGlassModeAtom = Atom.make((get) =>
  isWindowGlassAvailable
    ? normalizeWindowGlassMode(storedPreferencesOf(get(mobilePreferencesAtom))?.windowGlass)
    : "off",
);

interface WindowGlassNativeTarget {
  readonly mode: WindowGlassMode;
  readonly blurDp: number;
}

// Stays null until SQLite preferences finish loading so startup never overwrites the persisted
// native glass flag with false while preferences are still hydrating.
const windowGlassResolvedTargetAtom = Atom.make((get): WindowGlassNativeTarget | null => {
  const result = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(result)) return null;
  const mode = isWindowGlassAvailable ? normalizeWindowGlassMode(result.value.windowGlass) : "off";
  const intensity = normalizeWindowGlassIntensity(result.value.windowGlassIntensity);
  const plan = resolveWindowGlassPlan(
    mode,
    true,
    intensity,
    normalizeWindowGlassBlurStrength(result.value.windowGlassBlurStrength),
  );
  return { mode, blurDp: plan?.blurDp ?? 0 };
}).pipe(
  Atom.withEquality(
    (left: WindowGlassNativeTarget | null, right: WindowGlassNativeTarget | null) =>
      left === right ||
      (left !== null && right !== null && left.mode === right.mode && left.blurDp === right.blurDp),
  ),
);

function resolveThemeVariablesByAppearance(
  themeIds: MobileThemeIds,
  palettes: Readonly<Record<MobilePaletteThemeId, MaterialYouPalettes | null>>,
  glass: WindowGlassPlan | null,
  ephemeralPalette: EphemeralPalette | null = null,
): Readonly<Record<MobileThemeAppearance, ReadableTheme>> {
  if (ephemeralPalette !== null) {
    const palette = desktopColorsToPalette(ephemeralPalette.colors);
    const toneAppearance = ephemeralPalette.appearance;
    const base = getMobileThemeRuntimeVariables("desktop", toneAppearance, Platform.OS);
    const variables = materialYouPaletteToMobileThemeVariables(palette, toneAppearance, base);
    const resolved = resolveReadableTheme(variables, glass);
    return { light: resolved, dark: resolved };
  }
  const resolve = (appearance: MobileThemeAppearance) => {
    const themeId = themeIds[appearance];
    const palette = isMobilePaletteThemeId(themeId) ? palettes[themeId] : null;
    // Desktop palettes carry a fixed scheme; use their own surface luminance for tones.
    const toneAppearance =
      themeId === "desktop" && palette ? paletteAppearance(palette[appearance]) : appearance;
    const base = getMobileThemeRuntimeVariables(themeId, toneAppearance, Platform.OS);
    const variables = palette
      ? materialYouPaletteToMobileThemeVariables(palette[appearance], toneAppearance, base)
      : Z0LIVE_ENABLED && themeId === DEFAULT_MOBILE_THEME_ID
        ? applyElementsBrandAccent(base, toneAppearance)
        : base;
    return resolveReadableTheme(variables, glass);
  };
  return { light: resolve("light"), dark: resolve("dark") };
}

/** The appearance whose theme is on screen, read from the native scheme. */
export function resolveThemeAppearance(stored: Preferences | null): MobileThemeAppearance {
  const themeMode = normalizeMobileThemeMode(stored?.themeMode);
  if (themeMode !== "system") return themeMode;
  return Appearance.getColorScheme() === "dark" ? "dark" : "light";
}

function runtimeStateFor(stored: Preferences | null): MobileThemeRuntimeState {
  return {
    baseFontSize: resolveAppearancePreferences(stored).baseFontSize,
    fontId: resolveMobileFontId(stored?.fontId),
    monoFontId: resolveMobileMonoFontId(stored?.monoFontId),
    themeMode: normalizeMobileThemeMode(stored?.themeMode),
    themeAppearance: resolveThemeAppearance(stored),
  };
}

const themeRuntimeStateAtom = Atom.make((get) =>
  runtimeStateFor(storedPreferencesOf(get(mobilePreferencesAtom))),
).pipe(
  Atom.withEquality(
    (left: MobileThemeRuntimeState, right: MobileThemeRuntimeState) =>
      left.baseFontSize === right.baseFontSize &&
      left.fontId === right.fontId &&
      left.monoFontId === right.monoFontId &&
      left.themeMode === right.themeMode &&
      left.themeAppearance === right.themeAppearance,
  ),
);

// Native appearance and Uniwind text variables are process-global, so the
// last applied state is too. Setters apply ahead of the preference write so the
// first frame after a change already uses it; the atom subscription then sees
// no difference.
let appliedRuntimeState: MobileThemeRuntimeState | null = null;

function applyThemeRuntime(next: MobileThemeRuntimeState) {
  for (const operation of createMobileThemeRuntimeOperations(appliedRuntimeState, next)) {
    if (operation.kind === "update-text-variables") {
      Uniwind.updateCSSVariables(operation.themeName, operation.variables);
      continue;
    }
    if (operation.kind === "set-appearance-mode") {
      Appearance.setColorScheme(
        operation.themeMode === "system" ? "unspecified" : operation.appearance,
      );
    }
  }
  appliedRuntimeState = next;
}

function currentRuntimeState() {
  return appliedRuntimeState ?? appAtomRegistry.get(themeRuntimeStateAtom);
}

let windowGlassRequest = 0;
let pendingWindowGlassPersist: Promise<unknown> = Promise.resolve();

function queueWindowGlassPersist(work: Promise<unknown>) {
  pendingWindowGlassPersist = work.catch(() => undefined);
}

// Blur support is only known after the first native apply, so query with blur requested first.
// Wait for any in-flight SQLite save to flush before calling native setGlass, which may relaunch.
// Toggling Solid/Glass relaunches the activity; reopen Appearance instead of dropping to Home.
function windowGlassRestorePath(): string | undefined {
  const route = rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined;
  return route?.name === "SettingsAppearance" ? "/settings/appearance" : undefined;
}

function applyWindowGlassTarget(target: WindowGlassNativeTarget | null) {
  if (target === null) return;
  const request = ++windowGlassRequest;
  const enabled = target.mode !== "off";
  void pendingWindowGlassPersist.then(() => {
    if (request !== windowGlassRequest) return;
    return applyNativeWindowGlass(enabled, target.blurDp, windowGlassRestorePath()).then(
      (state) => {
        if (request !== windowGlassRequest) return;
        appAtomRegistry.set(windowGlassBlurSupportedAtom, state.blurSupported);
      },
    );
  });
}

/**
 * App-lifetime: applies theme preferences to the native runtime and holds the
 * system palette listeners. Holding them here instead of `keepAlive` lets the
 * fast-refresh disposer release the replaced module's AppState listeners.
 */
export function installAppearanceRuntime(): () => void {
  const unsubscribeRuntime = appAtomRegistry.subscribe(themeRuntimeStateAtom, applyThemeRuntime, {
    immediate: true,
  });
  const releasePalettes = appAtomRegistry.mount(systemColorPalettesAtom);
  const releaseDesktopPalettes = appAtomRegistry.mount(desktopColorPalettesAtom);
  const unsubscribeGlass = isWindowGlassAvailable
    ? appAtomRegistry.subscribe(windowGlassResolvedTargetAtom, applyWindowGlassTarget, {
        immediate: true,
      })
    : () => {};
  return () => {
    unsubscribeRuntime();
    releasePalettes();
    releaseDesktopPalettes();
    unsubscribeGlass();
  };
}

export function AppearancePreferencesProvider(props: { readonly children: ReactNode }) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const systemColorScheme = useColorScheme() === "dark" ? "dark" : "light";
  const storedPreferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : null;
  const preferences = useMemo(
    () => resolveAppearancePreferences(storedPreferences),
    [storedPreferences],
  );
  const androidNavigationStyle = resolveAndroidNavigationStyle(
    storedPreferences?.androidNavigationStyle,
    manufacturer,
    process.env.EXPO_PUBLIC_T3_FLOATING_TABS === "1",
  );
  const themeMode = normalizeMobileThemeMode(storedPreferences?.themeMode);
  const baseThemeAppearance = themeMode === "system" ? systemColorScheme : themeMode;
  const ephemeralPalette = ephemeralPaletteStore.useStore((s) => s);
  const themeAppearance: MobileThemeAppearance = ephemeralPalette
    ? ephemeralPalette.appearance
    : baseThemeAppearance;
  const resolvedThemeIds = resolveMobileThemeIds(storedPreferences ?? {});
  const themeIds = useMemo<MobileThemeIds>(
    () => ({ light: resolvedThemeIds.light, dark: resolvedThemeIds.dark }),
    [resolvedThemeIds.dark, resolvedThemeIds.light],
  );
  const themeId = themeIds[baseThemeAppearance];
  const systemColorsActive =
    ephemeralPalette === null && themeId === "material-you" && isSystemColorsAvailable;
  const systemColorPalettes = useAtomValue(systemColorPalettesAtom);
  const desktopColorPalettes = useAtomValue(desktopColorPalettesAtom);
  const wallpaperSeedRecord = useAtomValue(wallpaperPaletteRecordAtom);
  const wallpaperPalettes = useMemo(
    () =>
      wallpaperPaletteSetToPalettes({
        light: wallpaperSeedRecord.generatedLight,
        dark: wallpaperSeedRecord.generatedDark,
      }),
    [wallpaperSeedRecord],
  );
  const paletteThemeActive =
    ephemeralPalette !== null ||
    systemColorsActive ||
    themeId === "wallpaper" ||
    (themeId === "desktop" && desktopColorPalettes !== null);
  const windowGlass = useAtomValue(windowGlassModeAtom);
  const windowGlassMaterial = isWindowGlassAvailable
    ? normalizeElementalMaterial(storedPreferences?.windowGlassMaterial)
    : "none";
  const windowGlassIntensity = isWindowGlassAvailable
    ? normalizeWindowGlassIntensity(storedPreferences?.windowGlassIntensity)
    : DEFAULT_WINDOW_GLASS_INTENSITY;
  const windowGlassBlurStrength = isWindowGlassAvailable
    ? normalizeWindowGlassBlurStrength(storedPreferences?.windowGlassBlurStrength)
    : DEFAULT_WINDOW_GLASS_BLUR_STRENGTH;
  const windowGlassBlurSupported = useAtomValue(windowGlassBlurSupportedAtom);
  const backdropPhotoUri = useSyncExternalStore(
    subscribeBackdropPhotoUri,
    readBackdropPhotoUri,
    readBackdropPhotoUri,
  );
  const windowGlassPlan = useMemo(
    () =>
      resolveWindowGlassPlan(
        windowGlass,
        windowGlassBlurSupported,
        windowGlassIntensity,
        windowGlassBlurStrength,
      ),
    [windowGlass, windowGlassBlurSupported, windowGlassIntensity, windowGlassBlurStrength],
  );
  const glassTier = useGlassTier(isWindowGlassAvailable && windowGlass !== "off");
  const reducedMotion = useReduceMotionEnabled();
  const readableThemes = useMemo(
    () =>
      resolveThemeVariablesByAppearance(
        themeIds,
        {
          "material-you": systemColorPalettes,
          desktop: desktopColorPalettes,
          wallpaper: wallpaperPalettes,
        },
        windowGlassPlan,
        ephemeralPalette,
      ),
    [
      themeIds,
      systemColorPalettes,
      desktopColorPalettes,
      wallpaperPalettes,
      windowGlassPlan,
      ephemeralPalette,
    ],
  );
  const themeVariablesByAppearance = useMemo(
    () => ({
      light: readableThemes.light.variables,
      dark: readableThemes.dark.variables,
    }),
    [readableThemes],
  );
  const themeVariables = themeVariablesByAppearance[themeAppearance];
  const glassRootColor = readableThemes[themeAppearance].glassRootColor;
  const glassTextScrim = readableThemes[themeAppearance].glassTextScrim;
  const readablePlan = readableThemes[themeAppearance].plan ?? null;
  const windowGlassPane = readablePlan?.pane ?? null;
  const wallpaperPaletteRecord = useMemo<WallpaperPaletteRecord>(
    () => ({
      ...wallpaperSeedRecord,
      effectiveGlass: readablePlan
        ? { body: readablePlan.tint, local: readablePlan.plate ?? readablePlan.pane }
        : null,
    }),
    [wallpaperSeedRecord, readablePlan],
  );
  const activeThemeName = getMobileUniwindThemeName(
    ephemeralPalette ? "desktop" : themeId,
    themeAppearance,
  );
  const { baseFontSize, codeFontSize, codeWordBreak, terminalFontSize } = preferences;
  const appearance = useMemo(
    () => resolveAppearance({ baseFontSize, codeFontSize, codeWordBreak, terminalFontSize }),
    [baseFontSize, codeFontSize, codeWordBreak, terminalFontSize],
  );
  const isReady = AsyncResult.isSuccess(preferencesResult);
  const updatePreferences = useCallback(
    (patch: Partial<Preferences>) => {
      startTransition(() => {
        void savePreferences(patch);
      });
    },
    [savePreferences],
  );

  const updateThemePreferences = useCallback(
    (patch: Partial<Preferences>) => {
      void savePreferences(patch);
    },
    [savePreferences],
  );

  const setThemeIdForAppearance = useCallback(
    (appearance: MobileThemeAppearance, value: MobileThemeId) => {
      clearEphemeralPalette();
      // Read at call time: a second pick before the next render must build on
      // the first one's optimistic write.
      const selected = resolveMobileThemeIds(
        storedPreferencesOf(appAtomRegistry.get(mobilePreferencesAtom)) ?? {},
      );
      updateThemePreferences(
        createMobileThemeSelectionPatch(selected, baseThemeAppearance, appearance, value),
      );
    },
    [baseThemeAppearance, updateThemePreferences],
  );

  const setThemeIdForBothAppearances = useCallback(
    (value: MobileThemeId) => {
      clearEphemeralPalette();
      updateThemePreferences(createMobileThemePairPatch(value));
    },
    [updateThemePreferences],
  );

  const setThemeMode = useCallback(
    (value: MobileThemeMode) => {
      clearEphemeralPalette();
      const current = currentRuntimeState();

      // Clear forced appearance before publishing System so useColorScheme batches the system palette into the preference commit.
      if (value === "system") {
        Appearance.setColorScheme("unspecified");
      }
      const nextAppearance =
        value === "system" ? (Appearance.getColorScheme() === "dark" ? "dark" : "light") : value;
      const next = {
        ...current,
        themeAppearance: nextAppearance,
        themeMode: value,
      };

      if (value === "system") {
        appliedRuntimeState = next;
      } else {
        applyThemeRuntime(next);
      }
      updateThemePreferences({ themeMode: value });
    },
    [updateThemePreferences],
  );

  const setAndroidNavigationStyle = useCallback(
    (value: AndroidNavigationStyle) => updatePreferences({ androidNavigationStyle: value }),
    [updatePreferences],
  );

  const setBaseFontSize = useCallback(
    (value: number) => {
      applyThemeRuntime({ ...currentRuntimeState(), baseFontSize: value });
      updatePreferences({ baseFontSize: value });
    },
    [updatePreferences],
  );

  const fontId = resolveMobileFontId(storedPreferences?.fontId);
  const setFontId = useCallback(
    (value: MobileFontId) => {
      applyThemeRuntime({ ...currentRuntimeState(), fontId: value });
      updatePreferences({ fontId: value });
    },
    [updatePreferences],
  );

  const monoFontId = resolveMobileMonoFontId(storedPreferences?.monoFontId);
  const setMonoFontId = useCallback(
    (value: MobileMonoFontId) => {
      applyThemeRuntime({ ...currentRuntimeState(), monoFontId: value });
      updatePreferences({ monoFontId: value });
    },
    [updatePreferences],
  );

  const setTerminalFontSize = useCallback(
    (value: number | null) => {
      updatePreferences({ terminalFontSize: value });
    },
    [updatePreferences],
  );

  const setCodeFontSize = useCallback(
    (value: number | null) => {
      updatePreferences({ codeFontSize: value });
    },
    [updatePreferences],
  );

  const setCodeWordBreak = useCallback(
    (value: boolean) => {
      updatePreferences({ codeWordBreak: value });
    },
    [updatePreferences],
  );

  const setWindowGlass = useCallback(
    (value: WindowGlassMode) => {
      queueWindowGlassPersist(savePreferences({ windowGlass: value }));
    },
    [savePreferences],
  );

  const setWindowGlassMaterial = useCallback(
    (value: ElementalMaterial) => {
      updateThemePreferences({ windowGlassMaterial: value });
    },
    [updateThemePreferences],
  );

  const setWindowGlassBlurStrength = useCallback(
    (value: number) => {
      queueWindowGlassPersist(
        savePreferences({ windowGlassBlurStrength: normalizeWindowGlassBlurStrength(value) }),
      );
    },
    [savePreferences],
  );

  const setWindowGlassIntensity = useCallback(
    (value: number) => {
      queueWindowGlassPersist(
        savePreferences({ windowGlassIntensity: normalizeWindowGlassIntensity(value) }),
      );
    },
    [savePreferences],
  );

  const applyDesktopColorsJson = useCallback(
    (json: string): boolean => {
      const saved = saveDesktopColors(json);
      if (saved) {
        clearEphemeralPalette();
        void savePreferences(createMobileThemePairPatch("desktop"));
      }
      return saved;
    },
    [savePreferences],
  );

  const persistEphemeralPalette = useCallback((): boolean => {
    const current = ephemeralPaletteStore.get();
    if (!current) return false;
    return applyDesktopColorsJson(desktopColorsToJson(current.colors));
  }, [applyDesktopColorsJson]);

  const extractSystemWallpaperColors = useCallback(async (): Promise<boolean> => {
    const json = await extractWallpaperColors();
    if (!json) return false;
    // Extraction fills the Desktop slot, so it keeps Desktop-theme semantics (E-4).
    void savePreferences(createMobileThemePairPatch("desktop"));
    return true;
  }, [savePreferences]);

  const extractImageWallpaperColors = useCallback(
    async (uri: string): Promise<boolean> => {
      const json = await extractColorsFromImageUri(uri);
      if (!json) return false;
      void savePreferences(createMobileThemePairPatch("desktop"));
      if (storedPreferences?.matchMyScreenOptIn === true) {
        const seeds = seedsFromColorsJson(json);
        if (seeds.length > 0) void savePreferences({ matchMyScreenColors: seeds });
      }
      return true;
    },
    [savePreferences, storedPreferences?.matchMyScreenOptIn],
  );

  const matchMyScreenOptIn = storedPreferences?.matchMyScreenOptIn === true;
  const setMatchMyScreenOptIn = useCallback(
    (value: boolean) =>
      void savePreferences(
        value
          ? { matchMyScreenOptIn: true }
          : { matchMyScreenOptIn: false, matchMyScreenColors: [] },
      ),
    [savePreferences],
  );

  const mathRenderingEnabled = storedPreferences?.mathRenderingEnabled === true;
  const setMathRenderingEnabled = useCallback(
    (value: boolean) => updatePreferences({ mathRenderingEnabled: value }),
    [updatePreferences],
  );

  const value = useMemo(
    (): AppearancePreferencesContextValue => ({
      appearance,
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsAvailable: isSystemColorsAvailable,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      desktopColorPalettes,
      wallpaperPalettes,
      wallpaperPaletteRecord,
      ephemeralPalette,
      persistEphemeralPalette,
      paletteThemeActive,
      windowGlassAvailable: isWindowGlassAvailable,
      windowGlass,
      windowGlassMaterial,
      windowGlassIntensity,
      windowGlassBlurStrength,
      windowGlassBlurSupported,
      windowGlassPane,
      glassRootColor,
      glassTextScrim,
      setWindowGlass,
      setWindowGlassMaterial,
      setWindowGlassIntensity,
      setWindowGlassBlurStrength,
      applyDesktopColorsJson,
      extractSystemWallpaperColors,
      extractImageWallpaperColors,
      isReady,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      fontFamilies: MOBILE_FONT_FAMILIES[fontId],
      setFontId,
      monoFontId,
      monoFontFamily: MOBILE_MONO_FONT_FAMILIES[monoFontId],
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      matchMyScreenOptIn,
      setMatchMyScreenOptIn,
      setMathRenderingEnabled,
    }),
    [
      appearance,
      themeId,
      themeIds,
      themeMode,
      androidNavigationStyle,
      setAndroidNavigationStyle,
      themeAppearance,
      systemColorsActive,
      themeVariables,
      themeVariablesByAppearance,
      systemColorPalettes,
      desktopColorPalettes,
      wallpaperPalettes,
      wallpaperPaletteRecord,
      ephemeralPalette,
      persistEphemeralPalette,
      paletteThemeActive,
      windowGlass,
      windowGlassMaterial,
      windowGlassIntensity,
      windowGlassBlurStrength,
      windowGlassBlurSupported,
      windowGlassPane,
      glassRootColor,
      glassTextScrim,
      setWindowGlass,
      setWindowGlassMaterial,
      setWindowGlassIntensity,
      setWindowGlassBlurStrength,
      applyDesktopColorsJson,
      extractSystemWallpaperColors,
      extractImageWallpaperColors,
      isReady,
      setThemeIdForAppearance,
      setThemeIdForBothAppearances,
      setThemeMode,
      setBaseFontSize,
      fontId,
      setFontId,
      monoFontId,
      setMonoFontId,
      setTerminalFontSize,
      setCodeFontSize,
      setCodeWordBreak,
      mathRenderingEnabled,
      matchMyScreenOptIn,
      setMatchMyScreenOptIn,
      setMathRenderingEnabled,
    ],
  );

  return (
    <AppearancePreferencesContext.Provider value={value}>
      <ScopedTheme theme={activeThemeName}>
        <ScopedVariables variables={themeVariables}>
          {/* The one tint layer + Plane-A AGSL glass over the wallpaper in glass mode. */}
          <View style={{ flex: 1, backgroundColor: glassRootColor }}>
            {isWindowGlassAvailable && windowGlass !== "off" ? (
              <Z0LiquidGlassView
                kind="backdrop"
                preset={windowGlass}
                material={windowGlassMaterial}
                appearance={themeAppearance}
                intensity={windowGlassIntensity}
                photoUri={backdropPhotoUri ?? undefined}
                blurRadius={
                  (backdropPhotoUri && !windowGlassBlurSupported
                    ? blurStrengthToDp(windowGlassBlurStrength)
                    : (windowGlassPlan?.blurDp ?? 0)) * TIER_BLUR_SCALE[glassTier]
                }
                tintColor={glassRootColor}
                accentColor={themeVariables["--color-primary"]}
                reduceMotion={reducedMotion}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {props.children}
          </View>
        </ScopedVariables>
      </ScopedTheme>
    </AppearancePreferencesContext.Provider>
  );
}

export function useAppearancePreferences(): AppearancePreferencesContextValue {
  const context = use(AppearancePreferencesContext);
  if (!context) {
    throw new Error("useAppearancePreferences must be used within AppearancePreferencesProvider");
  }
  return context;
}

export function useAndroidFloatingTabs() {
  const { androidNavigationStyle } = useAppearancePreferences();
  return Platform.OS === "android" && androidNavigationStyle === "one-ui";
}
