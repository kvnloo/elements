/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useEffect, useRef, useState, type Ref } from "react";
import { Linking, Platform, Pressable, View, type ViewInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { runOnJS, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useZ0ComposerMicMode } from "./Z0MicModeStore";
import {
  isDictationAvailableForMode,
  resolveComposerMicGesture,
  resolveEffectiveMicMode,
  type DictationAvailability,
  type Z0ComposerMicMode,
} from "./micButtonLogic";
import { useZ0Handedness } from "./useZ0Handedness";
import { z0Haptics } from "./z0Haptics";

export interface Z0ComposerMicButtonProps {
  readonly ref?: Ref<ViewInstance>;
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly isDictationAvailable: boolean;
  /** Tri-state probe result; when set it wins over `isDictationAvailable` so first paint is final. */
  readonly dictationAvailability?: DictationAvailability;
  readonly liveVoiceEnabled: boolean;
  readonly disabled?: boolean;
  readonly onStartDictation: () => void;
  readonly onCancelDictation: () => void;
  readonly onStartLiveVoice: () => void;
}

/** Android API >= 31 hosts the ML Kit on-device dictation path; elsewhere "checking" stays unavailable. */
const DICTATION_OPTIMISTIC_WHILE_CHECKING =
  Platform.OS === "android" && Number(Platform.Version) >= 31;

const HOLD_MS = 260;
const SLIDE_UP_THRESHOLD = 44;
const MOVE_SLOP = 16;
// Dictation takes a beat to report `preparing`; this keeps the mic visibly active meanwhile.
const DICTATION_ACK_MS = 900;

/**
 * Unified bottom composer mic button backed by a single in-window RNGH gesture and `OverlayPortal`.
 * Tap launches remembered mode; slide up locks Live Voice; hold opens the opaque mode chooser.
 */
export function Z0ComposerMicButton({ ref, ...props }: Z0ComposerMicButtonProps) {
  const insets = useSafeAreaInsets();
  const { scale } = useAndroidControlSizing();
  const reducedMotion = useReduceMotionEnabled();
  const { layout } = useZ0Handedness();
  const { themeVariables, themeAppearance } = useAppearancePreferences();
  const [preferredMode, setPreferredMode] = useZ0ComposerMicMode();
  const [chooserVisible, setChooserVisible] = useState(false);
  const [hoveredMode, setHoveredMode] = useState<Z0ComposerMicMode | null>(null);
  const [pressed, setPressed] = useState(false);
  const [dictationAcked, setDictationAcked] = useState(false);
  const ackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chooserOpenRef = useRef(false);
  const slideLockedRef = useRef(false);
  const hoveredRef = useRef<Z0ComposerMicMode | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending hold timer on unmount
  useEffect(() => {
    return () => {
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      if (ackTimerRef.current) clearTimeout(ackTimerRef.current);
    };
  }, []);

  // While the first ML Kit probe is "checking", hold the remembered mode on Android API >= 31
  // instead of flashing the Live pill; a probe that resolves "unavailable" still falls back.
  const dictationAvailable = isDictationAvailableForMode(
    props.dictationAvailability ?? props.isDictationAvailable,
    DICTATION_OPTIMISTIC_WHILE_CHECKING,
  );
  const activeMode = resolveEffectiveMicMode(
    preferredMode,
    dictationAvailable,
    props.liveVoiceEnabled,
  );
  const canSwitchModes = dictationAvailable && props.liveVoiceEnabled;

  const openDictationSettings =
    activeMode === "dictate" &&
    props.state.phase === "error" &&
    props.state.errorAction === "settings";

  const dark = themeAppearance === "dark";
  const screenBg = flattenThemeColor(
    themeVariables["--color-screen"],
    dark ? "#0c0c0a" : "#fafaf8",
  );
  const primary = flattenThemeColor(themeVariables["--color-primary"], screenBg);
  const primaryFg = themeColorWithContrast(
    themeVariables["--color-primary-foreground"],
    primary,
    4.5,
  );
  // Strictly opaque Plane C card surface so rows behind the chooser never bleed through.
  const overlayBg = flattenThemeColor(
    themeVariables["--color-card-alt"],
    dark ? "#161618" : "#f7f7f8",
  );
  const itemIdleBg = flattenThemeColor(themeVariables["--color-secondary"], overlayBg);
  const foreground = themeColorWithContrast(themeVariables["--color-foreground"], overlayBg, 4.5);
  const muted = themeColorWithContrast(themeVariables["--color-foreground-muted"], overlayBg, 3.2);
  const border = themeVariables["--color-border"];

  const large = props.size === "large";
  const iconSize = Math.round((large ? 22 : 19) * scale);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const closeChooser = () => {
    chooserOpenRef.current = false;
    hoveredRef.current = null;
    setHoveredMode(null);
    setChooserVisible(false);
  };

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
    setDictationAcked(true);
    if (ackTimerRef.current) clearTimeout(ackTimerRef.current);
    ackTimerRef.current = setTimeout(() => {
      ackTimerRef.current = null;
      setDictationAcked(false);
    }, DICTATION_ACK_MS);
    props.onStartDictation();
  };

  const onGestureStart = () => {
    if (props.disabled) return;
    setPressed(true);
    slideLockedRef.current = false;
    hoveredRef.current = null;
    setHoveredMode(null);
    clearHoldTimer();
    if (!canSwitchModes) return;
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (slideLockedRef.current) return;
      chooserOpenRef.current = true;
      z0Haptics.confirm(reducedMotion);
      setChooserVisible(true);
    }, HOLD_MS);
  };

  const onGestureMove = (dx: number, dy: number) => {
    if (props.disabled) return;
    const dist = Math.hypot(dx, dy);
    if (!chooserOpenRef.current) {
      if (dist > MOVE_SLOP) clearHoldTimer();
      // Continuous Telegram-style slide-up locks directly into Live Voice without Pressable cancel.
      if (dy <= -SLIDE_UP_THRESHOLD && props.liveVoiceEnabled && !slideLockedRef.current) {
        slideLockedRef.current = true;
        z0Haptics.confirm(reducedMotion);
        hoveredRef.current = "live";
        setHoveredMode("live");
      } else if (slideLockedRef.current && dy > -SLIDE_UP_THRESHOLD + 12) {
        slideLockedRef.current = false;
        hoveredRef.current = null;
        setHoveredMode(null);
      }
      return;
    }
    // Chooser is open in-window: continuous vertical slide selects Live (top) or Dictate (bottom).
    let next: Z0ComposerMicMode | null = null;
    if (dy <= -84 && props.liveVoiceEnabled) next = "live";
    else if (dy <= -28 && dictationAvailable) next = "dictate";
    if (next !== hoveredRef.current) {
      hoveredRef.current = next;
      setHoveredMode(next);
      if (next !== null) z0Haptics.tick(reducedMotion);
    }
  };

  const onGestureFinish = (canceled: boolean, dx: number, dy: number) => {
    clearHoldTimer();
    setPressed(false);
    if (props.disabled || canceled || !activeMode) {
      slideLockedRef.current = false;
      return;
    }
    if (slideLockedRef.current && props.liveVoiceEnabled) {
      slideLockedRef.current = false;
      hoveredRef.current = null;
      setHoveredMode(null);
      launchMode("live", true);
      return;
    }
    if (chooserOpenRef.current) {
      const picked = hoveredRef.current;
      if (picked) {
        closeChooser();
        launchMode(picked, true);
      }
      // If lifted without hovering a row, leave chooser open so user can tap either option.
      return;
    }
    if (Math.hypot(dx, dy) <= MOVE_SLOP) {
      const outcome = resolveComposerMicGesture({
        intent: "primary_tap",
        currentMode: preferredMode,
        dictationAvailable,
        liveVoiceEnabled: props.liveVoiceEnabled,
      });
      if (outcome.kind === "launch") launchMode(outcome.mode);
    }
  };

  const movedX = useSharedValue(0);
  const movedY = useSharedValue(0);
  const lifted = useSharedValue(false);
  const pan = usePanGesture({
    enabled: !props.disabled,
    minDistance: 0,
    onBegin: () => {
      movedX.set(0);
      movedY.set(0);
      lifted.set(false);
      runOnJS(onGestureStart)();
    },
    onUpdate: (event) => {
      movedX.set(event.translationX);
      movedY.set(event.translationY);
      runOnJS(onGestureMove)(event.translationX, event.translationY);
    },
    onTouchesUp: () => {
      lifted.set(true);
    },
    // onFinalize, not onDeactivate: a tap with no move event fails the pan before it activates,
    // so onDeactivate never fires. That failure also reports `canceled`, so a lifted finger is
    // what tells a still tap from a stolen touch.
    onFinalize: (event) => {
      runOnJS(onGestureFinish)(event.canceled && !lifted.get(), movedX.get(), movedY.get());
    },
  });

  if (!activeMode) return null;

  const accessibilityLabel = openDictationSettings
    ? "Open microphone settings"
    : activeMode === "live"
      ? "Start Live Voice call (hold or slide up to switch between Dictate and Live Voice)"
      : "Start dictation (hold or slide up to switch between Dictate and Live Voice)";

  const dictating =
    activeMode === "dictate" &&
    (dictationAcked || props.state.phase === "preparing" || props.state.phase === "recording");
  const highlightedLive = hoveredMode === "live" || (hoveredMode === null && activeMode === "live");
  const highlightedDictate =
    hoveredMode === "dictate" || (hoveredMode === null && activeMode === "dictate");

  return (
    <>
      <GestureDetector gesture={pan}>
        <View
          ref={ref}
          accessible
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint="Tap to start, slide up for Live Voice, or hold to switch modes"
          testID="z0-composer-mic-button"
          style={{
            minWidth: 46,
            minHeight: 46,
            paddingHorizontal: activeMode === "live" ? 4 : 0,
            alignItems: "center",
            justifyContent: "center",
            opacity: props.disabled ? 0.4 : pressed ? 0.55 : 1,
          }}
        >
          <View
            style={{
              height: 36,
              minWidth: 36,
              paddingHorizontal: activeMode === "live" || hoveredMode === "live" ? 8 : 0,
              borderRadius: 18,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              borderWidth: activeMode === "live" || hoveredMode === "live" || dictating ? 1 : 0,
              borderColor:
                activeMode === "live" || hoveredMode === "live" || dictating
                  ? themeColorWithAlpha(primary, 0.65)
                  : "transparent",
              backgroundColor:
                hoveredMode === "live"
                  ? themeColorWithAlpha(primary, 0.28)
                  : activeMode === "live"
                    ? themeColorWithAlpha(primary, 0.16)
                    : dictating
                      ? themeColorWithAlpha(primary, 0.28)
                      : "transparent",
            }}
          >
            <SymbolView
              name={activeMode === "live" || hoveredMode === "live" ? "headphones" : "mic"}
              size={iconSize}
              tintColor={
                activeMode === "live" || hoveredMode === "live"
                  ? primary
                  : dictating
                    ? primary
                    : themeVariables["--color-foreground"]
              }
              type="monochrome"
            />
            {activeMode === "live" || hoveredMode === "live" ? (
              <Text style={{ color: primary, fontSize: 10, fontWeight: "700" }}>Live</Text>
            ) : null}
          </View>
        </View>
      </GestureDetector>

      {chooserVisible ? (
        <OverlayPortal>
          <View
            testID="z0-mic-mode-chooser"
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              justifyContent: "flex-end",
              alignItems: layout.isLeft ? "flex-start" : "flex-end",
              paddingBottom: Math.max(insets.bottom, 16) + 84,
              paddingHorizontal: 16,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close voice mode switcher"
              onPress={closeChooser}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: dark ? "rgba(0,0,0,0.44)" : "rgba(0,0,0,0.22)",
              }}
            />
            <View
              style={{
                minWidth: 244,
                borderRadius: 20,
                overflow: "hidden",
                borderWidth: 1,
                borderColor: border,
                backgroundColor: overlayBg,
                padding: 8,
                gap: 6,
                shadowColor: dark ? "#0c0c0a" : "#18181b",
                shadowOpacity: 0.28,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 8 },
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: highlightedLive }}
                onPress={() => {
                  closeChooser();
                  launchMode("live", true);
                }}
                style={{
                  minHeight: 50,
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: highlightedLive ? primary : itemIdleBg,
                }}
              >
                <SymbolView
                  name="headphones"
                  size={18}
                  tintColor={highlightedLive ? primaryFg : foreground}
                  type="monochrome"
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      color: highlightedLive ? primaryFg : foreground,
                      fontSize: 14,
                      fontWeight: "700",
                    }}
                  >
                    Live Voice
                  </Text>
                  <Text
                    style={{
                      color: highlightedLive ? themeColorWithAlpha(primaryFg, 0.85) : muted,
                      fontSize: 11,
                    }}
                  >
                    Full-duplex voice call
                  </Text>
                </View>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: highlightedDictate }}
                onPress={() => {
                  closeChooser();
                  launchMode("dictate", true);
                }}
                style={{
                  minHeight: 50,
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  backgroundColor: highlightedDictate ? primary : itemIdleBg,
                }}
              >
                <SymbolView
                  name="mic"
                  size={18}
                  tintColor={highlightedDictate ? primaryFg : foreground}
                  type="monochrome"
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      color: highlightedDictate ? primaryFg : foreground,
                      fontSize: 14,
                      fontWeight: "700",
                    }}
                  >
                    Dictate (STT)
                  </Text>
                  <Text
                    style={{
                      color: highlightedDictate ? themeColorWithAlpha(primaryFg, 0.85) : muted,
                      fontSize: 11,
                    }}
                  >
                    Speech-to-text into composer
                  </Text>
                </View>
              </Pressable>
            </View>
          </View>
        </OverlayPortal>
      ) : null}
    </>
  );
}
