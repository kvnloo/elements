/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { colorWithAlphaHex } from "../glass/windowGlass";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";

/** dp. The full composer row plus toolbar is ~120-160dp taller once attachments or menus show. */
export const ZERO_KEYBOARD_DOCK_HEIGHT = 56;
const ORB_SIZE = 52;
const HOLD_MS = 280;

export interface ZeroKeyboardDockProps {
  readonly disabled: boolean;
  readonly dictationAvailable: boolean;
  readonly liveVoiceEnabled: boolean;
  /** Replaces the whisper pill while an agent runs, so stopping stays one thumb tap. */
  readonly onStop?: (() => void) | undefined;
  readonly onDictate: () => void;
  readonly onLiveVoice: () => void;
  readonly onKeyboard: () => void;
}

/**
 * The zero-keyboard composer: tap the orb (or the pill) to dictate, press and hold the orb for a
 * z0live call on this thread, and the small keyboard key is the rare typed fallback. Static
 * styling only; nothing repaints while idle.
 */
export function ZeroKeyboardDock(props: ZeroKeyboardDockProps) {
  const reducedMotion = useReduceMotionEnabled();
  const { layout } = useZ0Handedness();
  const { themeVariables } = useAppearancePreferences();
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-border"];
  const danger = themeVariables["--color-danger"] || foreground;

  const canTap = props.dictationAvailable || props.liveVoiceEnabled;
  const tap = () => {
    if (props.disabled) return;
    if (props.dictationAvailable) {
      z0Haptics.detent(reducedMotion);
      props.onDictate();
    } else if (props.liveVoiceEnabled) {
      z0Haptics.confirm(reducedMotion);
      props.onLiveVoice();
    }
  };
  const hold = () => {
    if (props.disabled || !props.liveVoiceEnabled) return;
    z0Haptics.confirm(reducedMotion);
    props.onLiveVoice();
  };

  const pillLabel = props.onStop
    ? "Stop agent"
    : props.dictationAvailable
      ? props.liveVoiceEnabled
        ? "Tap to speak · hold orb to talk live"
        : "Tap to speak"
      : "Hold orb to talk live";

  return (
    <View
      testID="z0-zero-keyboard-dock"
      style={{
        height: ZERO_KEYBOARD_DOCK_HEIGHT,
        flexDirection: layout.flexDirection,
        alignItems: "center",
        gap: 10,
      }}
    >
      <Pressable
        testID="z0-zero-keyboard-orb"
        accessibilityRole="button"
        accessibilityLabel={props.dictationAvailable ? "Dictate" : "Talk live"}
        accessibilityHint={
          props.liveVoiceEnabled ? "Press and hold for a live voice call on this thread" : undefined
        }
        accessibilityActions={
          props.liveVoiceEnabled ? [{ name: "longpress", label: "Talk live" }] : undefined
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") hold();
        }}
        disabled={props.disabled || !canTap}
        delayLongPress={HOLD_MS}
        onPress={tap}
        onLongPress={hold}
        hitSlop={6}
        style={({ pressed }) => ({
          width: ORB_SIZE,
          height: ORB_SIZE,
          borderRadius: ORB_SIZE / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: primary,
          borderWidth: 4,
          borderColor: colorWithAlphaHex(primary, 0.28),
          opacity: props.disabled ? 0.45 : 1,
          transform: [{ scale: pressed && !reducedMotion ? 0.94 : 1 }],
        })}
      >
        <SymbolView
          name={props.dictationAvailable ? "mic" : "headphones"}
          size={22}
          tintColor={primaryFg}
          type="monochrome"
        />
      </Pressable>
      <Pressable
        testID="z0-zero-keyboard-pill"
        accessibilityRole="button"
        accessibilityLabel={pillLabel}
        disabled={props.onStop ? false : props.disabled || !canTap}
        onPress={props.onStop ?? tap}
        style={{
          flex: 1,
          height: 44,
          borderRadius: 22,
          paddingHorizontal: 16,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          borderWidth: 1,
          borderColor: props.onStop ? colorWithAlphaHex(danger, 0.5) : border,
          backgroundColor: props.onStop ? colorWithAlphaHex(danger, 0.12) : "transparent",
        }}
      >
        {props.onStop ? (
          <SymbolView name="stop.fill" size={14} tintColor={danger} type="monochrome" />
        ) : null}
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: props.onStop ? danger : muted, fontSize: 13 }}
        >
          {pillLabel}
        </Text>
      </Pressable>
      <Pressable
        testID="z0-zero-keyboard-type"
        accessibilityRole="button"
        accessibilityLabel="Type instead"
        onPress={() => {
          z0Haptics.tick(reducedMotion);
          props.onKeyboard();
        }}
        hitSlop={4}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <SymbolView name="keyboard" size={16} tintColor={muted} type="monochrome" />
      </Pressable>
    </View>
  );
}
