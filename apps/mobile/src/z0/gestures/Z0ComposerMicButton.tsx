/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { resolveMicChord } from "@t3tools/z0-gestures/mic-chord";
import { useState, type RefObject } from "react";
import { Linking, Modal, Pressable, View, type ViewInstance } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { colorWithAlphaHex } from "../glass/windowGlass";
import { Z0LiquidGlassView } from "../glass/Z0LiquidGlassView";
import { useZ0ComposerMicMode } from "./Z0MicModeStore";
import {
  resolveComposerMicGesture,
  resolveEffectiveMicMode,
  type Z0ComposerMicMode,
} from "./micButtonLogic";
import { useZ0Handedness } from "./useZ0Handedness";
import { z0Haptics } from "./z0Haptics";

export interface Z0ComposerMicButtonProps {
  readonly buttonRef?: RefObject<ViewInstance | null>;
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly isDictationAvailable: boolean;
  readonly liveVoiceEnabled: boolean;
  readonly disabled?: boolean;
  readonly onStartDictation: () => void;
  readonly onCancelDictation: () => void;
  readonly onStartLiveVoice: () => void;
}

/**
 * Dash-style unified bottom composer mic button:
 * - Single tap launches remembered mode (STT Dictate or Live Voice).
 * - Long press or upward slide toggles between STT Dictate and z0live Live Voice.
 */
export function Z0ComposerMicButton(props: Z0ComposerMicButtonProps) {
  const { scale } = useAndroidControlSizing();
  const reducedMotion = useReduceMotionEnabled();
  const { layout } = useZ0Handedness();
  const {
    themeVariables,
    windowGlass,
    windowGlassMaterial,
    windowGlassIntensity,
    windowGlassAvailable,
  } = useAppearancePreferences();
  const [preferredMode, setPreferredMode] = useZ0ComposerMicMode();
  const [chooserVisible, setChooserVisible] = useState(false);
  const [touchOrigin, setTouchOrigin] = useState<{
    readonly x: number;
    readonly y: number;
    readonly ts: number;
  } | null>(null);
  const [slideHint, setSlideHint] = useState<"idle" | "live" | "dictate">("idle");

  const activeMode = resolveEffectiveMicMode(
    preferredMode,
    props.isDictationAvailable,
    props.liveVoiceEnabled,
  );
  if (!activeMode) return null;

  const openDictationSettings =
    activeMode === "dictate" &&
    props.state.phase === "error" &&
    props.state.errorAction === "settings";

  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const sheetBg = themeVariables["--color-sheet-solid"];
  const scrimBg = themeVariables["--color-backdrop"];

  const large = props.size === "large";
  const iconSize = Math.round((large ? 22 : 19) * scale);

  const launchMode = (mode: Z0ComposerMicMode, persist = false) => {
    if (props.disabled) return;
    if (persist) setPreferredMode(mode);
    if (mode === "live") {
      z0Haptics.confirm(reducedMotion);
      props.onStartLiveVoice();
      return;
    }
    if (openDictationSettings) {
      props.onCancelDictation();
      void Linking.openSettings();
      return;
    }
    z0Haptics.detent(reducedMotion);
    props.onStartDictation();
  };

  const handleLongPress = () => {
    if (props.disabled) return;
    if (!props.isDictationAvailable || !props.liveVoiceEnabled) {
      launchMode(activeMode);
      return;
    }
    z0Haptics.confirm(reducedMotion);
    setSlideHint("idle");
    setChooserVisible(true);
  };

  const accessibilityLabel =
    openDictationSettings
      ? "Open microphone settings"
      : activeMode === "live"
        ? "Start Live Voice call (long press to switch between Dictate and Live Voice)"
        : "Start dictation (long press to switch between Dictate and Live Voice)";

  return (
    <>
      <Pressable
        ref={props.buttonRef}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint="Tap to start, or long press to switch between STT Dictate and Live Voice"
        disabled={props.disabled}
        delayLongPress={230}
        onPressIn={(event) => {
          setTouchOrigin({
            x: event.nativeEvent.pageX,
            y: event.nativeEvent.pageY,
            ts: Date.now(),
          });
          setSlideHint("idle");
        }}
        onTouchMove={(event) => {
          if (!touchOrigin || props.disabled) return;
          const dx = event.nativeEvent.pageX - touchOrigin.x;
          const dy = event.nativeEvent.pageY - touchOrigin.y;
          const chord = resolveMicChord({
            dx,
            dy,
            elapsedMs: Date.now() - touchOrigin.ts,
            isLeft: layout.isLeft,
            released: false,
            holdMs: 230,
            slideThresholdPx: 36,
          });
          if (chord.intent === "slide_up_lock" && slideHint !== "live") {
            z0Haptics.tick(reducedMotion);
            setSlideHint("live");
          } else if (chord.intent === "slide_inward_quick" && slideHint !== "dictate") {
            z0Haptics.tick(reducedMotion);
            setSlideHint("dictate");
          }
        }}
        onLongPress={handleLongPress}
        onPress={() => {
          if (chooserVisible) return;
          if (slideHint === "live" && props.liveVoiceEnabled) {
            launchMode("live", true);
            return;
          }
          if (slideHint === "dictate" && props.isDictationAvailable) {
            launchMode("dictate", true);
            return;
          }
          const outcome = resolveComposerMicGesture({
            intent: "primary_tap",
            currentMode: preferredMode,
            dictationAvailable: props.isDictationAvailable,
            liveVoiceEnabled: props.liveVoiceEnabled,
          });
          if (outcome.kind === "launch") launchMode(outcome.mode);
        }}
        onPressOut={() => {
          setTouchOrigin(null);
          setSlideHint("idle");
        }}
        style={{
          minWidth: 44,
          minHeight: 44,
          paddingHorizontal: activeMode === "live" ? 6 : 0,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.4 : 1,
        }}
      >
        <View
          style={{
            height: 36,
            minWidth: 36,
            paddingHorizontal: activeMode === "live" ? 8 : 0,
            borderRadius: 18,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            borderWidth: activeMode === "live" ? 1 : 0,
            borderColor: activeMode === "live" ? colorWithAlphaHex(primary, 0.55) : "transparent",
            backgroundColor:
              activeMode === "live" ? colorWithAlphaHex(primary, 0.16) : "transparent",
          }}
        >
          <SymbolView
            name={activeMode === "live" ? "headphones" : "mic"}
            size={iconSize}
            tintColor={activeMode === "live" ? primary : foreground}
            type="monochrome"
          />
          {activeMode === "live" ? (
            <Text style={{ color: primary, fontSize: 10, fontWeight: "700" }}>Live</Text>
          ) : null}
        </View>
      </Pressable>

      <Modal
        transparent
        visible={chooserVisible}
        animationType="fade"
        onRequestClose={() => setChooserVisible(false)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close voice mode switcher"
          onPress={() => setChooserVisible(false)}
          style={{
            flex: 1,
            justifyContent: "flex-end",
            alignItems: layout.isLeft ? "flex-start" : "flex-end",
            paddingBottom: 92,
            paddingHorizontal: 16,
            backgroundColor: scrimBg,
          }}
        >
          <View
            style={{
              minWidth: 232,
              borderRadius: 24,
              overflow: "hidden",
              borderWidth: 1,
              borderColor: border,
              backgroundColor:
                windowGlassAvailable && windowGlass !== "off"
                  ? colorWithAlphaHex(cardBg, 0.78)
                  : sheetBg,
              padding: 8,
              gap: 6,
            }}
          >
            {windowGlassAvailable && windowGlass !== "off" ? (
              <Z0LiquidGlassView
                kind="lens"
                preset={windowGlass}
                material={windowGlassMaterial}
                intensity={windowGlassIntensity}
                blurRadius={24}
                cornerRadius={24}
                tintColor={colorWithAlphaHex(cardBg, 0.52)}
                accentColor={primary}
                reduceMotion={reducedMotion}
                captureBackdrop={false}
                pointerEvents="none"
                style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
              />
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeMode === "live" }}
              onPress={() => {
                setChooserVisible(false);
                launchMode("live", true);
              }}
              style={{
                minHeight: 48,
                borderRadius: 16,
                paddingHorizontal: 14,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                backgroundColor:
                  activeMode === "live" ? primary : colorWithAlphaHex(cardBg, 0.55),
              }}
            >
              <SymbolView
                name="headphones"
                size={18}
                tintColor={activeMode === "live" ? primaryFg : foreground}
                type="monochrome"
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: activeMode === "live" ? primaryFg : foreground,
                    fontSize: 14,
                    fontWeight: "700",
                  }}
                >
                  Live Voice (z0live)
                </Text>
                <Text
                  style={{
                    color: activeMode === "live" ? primaryFg : muted,
                    fontSize: 11,
                  }}
                >
                  Realtime voice attached to this thread
                </Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: activeMode === "dictate" }}
              onPress={() => {
                setChooserVisible(false);
                launchMode("dictate", true);
              }}
              style={{
                minHeight: 48,
                borderRadius: 16,
                paddingHorizontal: 14,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                backgroundColor:
                  activeMode === "dictate" ? primary : colorWithAlphaHex(cardBg, 0.55),
              }}
            >
              <SymbolView
                name="mic"
                size={18}
                tintColor={activeMode === "dictate" ? primaryFg : foreground}
                type="monochrome"
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: activeMode === "dictate" ? primaryFg : foreground,
                    fontSize: 14,
                    fontWeight: "700",
                  }}
                >
                  Dictate (STT)
                </Text>
                <Text
                  style={{
                    color: activeMode === "dictate" ? primaryFg : muted,
                    fontSize: 11,
                  }}
                >
                  Speech-to-text into composer
                </Text>
              </View>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}
