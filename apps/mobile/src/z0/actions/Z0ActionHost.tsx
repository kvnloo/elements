/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated surface; English-only until it graduates. */
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useEffect, useRef } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { MOBILE_THEME_IDS } from "../../lib/mobileTheme";
import type { Preferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { callCaption, callState, hangUp, setMuted } from "../call-controller";
import { RoutedFeedCard } from "../cards/FeedCardView";
import { drivingMode } from "./drivingMode";
import { EphemeralSurfaceOverlay } from "./EphemeralSurfaceOverlay";
import { applyEphemeralPalette } from "./ephemeralPalette";
import { z0ActionNotice } from "./notice";
import { environmentThemeToEphemeralPalette, serverThemeGeneration } from "./serverThemeSync";
import { hideSpeechBrief, speechBrief } from "./speechBrief";
import {
  notifyZ0ActionStateChanged,
  registerZ0ActionEnv,
  runZ0Action,
  Z0_SETTING_KEYS,
  type Z0AppStateSnapshot,
  type Z0SettingKey,
} from "./z0Action";

const PHASE_WORD = {
  idle: "Ready",
  connecting: "Connecting",
  listening: "Listening",
  hearing: "Hearing you",
  thinking: "Thinking",
  speaking: "Speaking",
  error: "Call ended",
} as const;

/**
 * Mounted once at the app root. Binds the action registry to all live settings & appearance
 * setters, then renders the four things an action can put on screen: the outcome pill
 * (Click/Text), the floating ephemeral surface overlay, the speech brief sheet, and the
 * Eyes-Free overlay.
 */
export function Z0ActionHost(props: { readonly navigate: (href: string) => void }) {
  const prefs = useAppearancePreferences();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const storedPreferences = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value
    : null;
  const { navigate } = props;
  const {
    setThemeMode,
    setThemeIdForBothAppearances,
    setWindowGlass,
    setWindowGlassBlurStrength,
    setWindowGlassMaterial,
    setWindowGlassIntensity,
    setBaseFontSize,
    setFontId,
    setMonoFontId,
    setCodeFontSize,
    setTerminalFontSize,
    persistEphemeralPalette,
  } = prefs;

  const patchPreferences = useCallback(
    (patch: Partial<Preferences>) => {
      void savePreferences(patch);
    },
    [savePreferences],
  );

  const snapshotRef = useRef<
    Omit<Z0AppStateSnapshot, "filters" | "drivingMode" | "surface" | "availableActions">
  >({
    themeMode: prefs.themeMode,
    themeId: prefs.themeId,
    themeAppearance: prefs.themeAppearance,
    ephemeralPalette: prefs.ephemeralPalette,
    windowGlass: prefs.windowGlass,
    windowGlassMaterial: prefs.windowGlassMaterial,
    windowGlassIntensity: prefs.windowGlassIntensity,
    windowGlassBlurStrength: prefs.windowGlassBlurStrength,
    fontId: prefs.fontId,
    monoFontId: prefs.monoFontId,
    baseFontSize: prefs.appearance.baseFontSize,
    codeFontSize: prefs.appearance.isCodeFontSizeCustom ? prefs.appearance.codeFontSize : null,
    terminalFontSize: prefs.appearance.isTerminalFontSizeCustom
      ? prefs.appearance.terminalFontSize
      : null,
    settings: {},
    themeVariables: prefs.themeVariables,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps `get_state` / `window.elements.onState` synchronized with latest React preferences.
  useEffect(() => {
    const settings: Partial<Record<Z0SettingKey, unknown>> = {};
    if (storedPreferences) {
      for (const key of Z0_SETTING_KEYS) {
        if (storedPreferences[key] !== undefined) {
          settings[key] = storedPreferences[key];
        }
      }
    }
    snapshotRef.current = {
      themeMode: prefs.themeMode,
      themeId: prefs.themeId,
      themeAppearance: prefs.themeAppearance,
      ephemeralPalette: prefs.ephemeralPalette,
      windowGlass: prefs.windowGlass,
      windowGlassMaterial: prefs.windowGlassMaterial,
      windowGlassIntensity: prefs.windowGlassIntensity,
      windowGlassBlurStrength: prefs.windowGlassBlurStrength,
      fontId: prefs.fontId,
      monoFontId: prefs.monoFontId,
      baseFontSize: prefs.appearance.baseFontSize,
      codeFontSize: prefs.appearance.isCodeFontSizeCustom ? prefs.appearance.codeFontSize : null,
      terminalFontSize: prefs.appearance.isTerminalFontSizeCustom
        ? prefs.appearance.terminalFontSize
        : null,
      settings: settings as Partial<Pick<Preferences, Z0SettingKey>>,
      themeVariables: prefs.themeVariables,
    };
    notifyZ0ActionStateChanged();
  }, [
    storedPreferences,
    prefs.themeMode,
    prefs.themeId,
    prefs.themeAppearance,
    prefs.ephemeralPalette,
    prefs.windowGlass,
    prefs.windowGlassMaterial,
    prefs.windowGlassIntensity,
    prefs.windowGlassBlurStrength,
    prefs.fontId,
    prefs.monoFontId,
    prefs.appearance,
    prefs.themeVariables,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the action registry's env entry until unmount.
  useEffect(
    () =>
      registerZ0ActionEnv({
        setThemeMode,
        setThemeId: setThemeIdForBothAppearances,
        setWindowGlass,
        setBlurStrength: setWindowGlassBlurStrength,
        setWindowGlassMaterial,
        setWindowGlassIntensity,
        setBaseFontSize,
        setFontId,
        setMonoFontId,
        setCodeFontSize,
        setTerminalFontSize,
        persistEphemeralPalette,
        patchPreferences,
        getStateSnapshot: () => snapshotRef.current,
        navigate,
      }),
    [
      setThemeMode,
      setThemeIdForBothAppearances,
      setWindowGlass,
      setWindowGlassBlurStrength,
      setWindowGlassMaterial,
      setWindowGlassIntensity,
      setBaseFontSize,
      setFontId,
      setMonoFontId,
      setCodeFontSize,
      setTerminalFontSize,
      persistEphemeralPalette,
      patchPreferences,
      navigate,
    ],
  );

  return (
    <>
      <ServerThemeSync />
      <EphemeralSurfaceOverlay />
      <SpeechBriefSheet />
      <ActionNotice />
      <EyesFreeOverlay />
    </>
  );
}

/** Adopts live `t3_theme_set` changes pushed from connected T3 servers onto Elements mobile. */
function ServerThemeSync() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const seenRef = useRef<Map<string, string>>(new Map());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to live server theme updates after initial hydration.
  useEffect(() => {
    for (const [envId, config] of configs.entries()) {
      const settings = config.settings;
      const rev = {
        defaultTheme: settings.defaultTheme ?? "",
        defaultThemeSetAt: settings.defaultThemeSetAt ?? "",
        defaultAppearance: settings.defaultAppearance ?? "",
        defaultAppearanceSetAt: settings.defaultAppearanceSetAt ?? "",
      };
      const gen = serverThemeGeneration(rev);
      const prev = seenRef.current.get(envId);
      if (prev === undefined) {
        seenRef.current.set(envId, gen);
        continue;
      }
      if (prev === gen) continue;
      seenRef.current.set(envId, gen);

      if (rev.defaultTheme) {
        const published = config.environmentThemes?.find((t) => t.id === rev.defaultTheme);
        if (published) {
          const palette = environmentThemeToEphemeralPalette(published);
          if (palette) {
            applyEphemeralPalette(palette);
            notifyZ0ActionStateChanged();
          }
        } else if ((MOBILE_THEME_IDS as readonly string[]).includes(rev.defaultTheme)) {
          runZ0Action("set_theme", { mode: rev.defaultTheme });
        }
      }
      if (
        (rev.defaultAppearance === "light" ||
          rev.defaultAppearance === "dark" ||
          rev.defaultAppearance === "system") &&
        rev.defaultAppearanceSetAt >= rev.defaultThemeSetAt
      ) {
        runZ0Action("set_theme", { mode: rev.defaultAppearance });
      }
    }
  }, [configs]);

  return null;
}

function ActionNotice() {
  const notice = z0ActionNotice.useStore((s) => s);
  const insets = useSafeAreaInsets();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismiss timer for the pill.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => z0ActionNotice.set(null), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        top: insets.top + 8,
        left: 0,
        right: 0,
        alignItems: "center",
        zIndex: 50,
      }}
    >
      <View
        style={{
          borderRadius: 999,
          backgroundColor: "rgba(20,20,24,0.92)",
          paddingHorizontal: 16,
          paddingVertical: 10,
        }}
      >
        <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>{notice.text}</Text>
      </View>
    </View>
  );
}

/** Charts, cards and diffs that go with what the assistant is saying, kept off the orb. */
function SpeechBriefSheet() {
  const brief = speechBrief.useStore((s) => s);
  const driving = drivingMode.useStore((s) => s);
  const live = callState.useStore((s) => s.phase !== "idle" && s.phase !== "error");
  const insets = useSafeAreaInsets();
  // A brief belongs to one live call. Driving never shows visual-only content; the model still gets its tool result.
  if (!brief.open || driving || !live) return null;
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        maxHeight: "62%",
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        backgroundColor: "rgba(18,18,22,0.96)",
        paddingBottom: insets.bottom + 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: "#fff", fontWeight: "700", fontSize: 15, padding: 16 }}>
          Speech brief
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close speech brief"
          onPress={hideSpeechBrief}
          style={{ minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: "#fff", fontSize: 18 }}>✕</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingBottom: 8 }}>
        {brief.cards.map((raw, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- cards have no id; the list is replaced wholesale.
          <RoutedFeedCard key={index} raw={raw} />
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * Eyes-Free: black, large, high contrast, three controls. Tapping the status area ends the mode;
 * the buttons are deliberately 96pt so they are hittable without looking.
 */
function EyesFreeOverlay() {
  const on = drivingMode.useStore((s) => s);
  const state = callState.useStore((s) => s);
  const caption = callCaption.useStore((s) => s);
  const insets = useSafeAreaInsets();
  if (!on) return null;
  const live = state.phase !== "idle" && state.phase !== "error";
  return (
    <View
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "#000",
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: 24,
        gap: 24,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Driving mode on. Hold to turn off."
        delayLongPress={600}
        onLongPress={() => drivingMode.set(false)}
        style={{ flex: 1, justifyContent: "center", gap: 20 }}
      >
        <Text style={{ color: "#fff", fontSize: 44, fontWeight: "800" }}>
          {PHASE_WORD[state.phase]}
        </Text>
        {caption ? (
          <Text numberOfLines={4} style={{ color: "#ffd60a", fontSize: 28, lineHeight: 36 }}>
            {caption.text}
          </Text>
        ) : null}
        <Text style={{ color: "#9a9a9a", fontSize: 18 }}>Driving mode · hold to exit</Text>
      </Pressable>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <BigButton
          label={state.muted ? "Unmute" : "Mute"}
          onPress={() => setMuted(!state.muted)}
          disabled={!live}
        />
        <BigButton label="End call" onPress={() => void hangUp()} disabled={!live} danger />
      </View>
    </View>
  );
}

function BigButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{
        flex: 1,
        minHeight: 96,
        borderRadius: 24,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.danger ? "#ff453a" : "#fff",
        opacity: props.disabled ? 0.35 : 1,
      }}
    >
      <Text style={{ color: props.danger ? "#fff" : "#000", fontSize: 28, fontWeight: "800" }}>
        {props.label}
      </Text>
    </Pressable>
  );
}
