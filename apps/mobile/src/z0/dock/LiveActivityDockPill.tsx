import { useGT } from "gt-react-native";
import { memo, useEffect, useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  LIVE_ACTIVITY_MIN_TOUCH_DP,
  resolveLiveActivityPill,
  type LiveActivityStatus,
} from "./liveActivityPill";

export interface LiveActivityDockStatus extends LiveActivityStatus {
  readonly onOpenVoice?: () => void;
  readonly onOpenApprovals?: () => void;
}

/**
 * Live activity pill in the bottom dock (moved from the top island wing so it sits in thumb reach
 * beside the voice/settings capsule). Tapping opens the active-threads card above the dock.
 */
export const LiveActivityDockPill = memo(function LiveActivityDockPill({
  status,
  capsuleStyle,
}: {
  readonly status: LiveActivityDockStatus | undefined;
  readonly capsuleStyle: {
    readonly backgroundColor: string;
    readonly borderColor: string;
    readonly borderTopColor: string;
  };
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const { side } = useZ0Handedness();
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const model = resolveLiveActivityPill(status);
  const pulse = useSharedValue(0.8);
  const pillRef = useRef<ComponentRef<typeof Pressable>>(null);
  const [anchorY, setAnchorY] = useState<number | null>(null);
  const window = useWindowDimensions();

  const appActive = useAppActive();
  const pulses = model.pulses && !reduceMotion && appActive;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives ambient pulse on the Reanimated UI thread
  useEffect(() => {
    if (!pulses) {
      cancelAnimation(pulse);
      pulse.set(0.8);
      return;
    }
    pulse.set(
      withRepeat(
        withSequence(withTiming(1, { duration: 900 }), withTiming(0.35, { duration: 900 })),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(pulse);
  }, [pulses, pulse]);

  const dotStyle = useAnimatedStyle(() => ({
    opacity: pulse.get(),
    transform: [{ scale: interpolate(pulse.get(), [0.35, 1], [0.82, 1.16]) }],
  }));

  if (!model.visible || !status) return null;

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0b0c0c" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const cardBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#151614" : "#f7f6f2");
  const border = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.18 : 0.12);
  const topHighlight = themeColorWithAlpha(theme["--color-foreground"], dark ? 0.24 : 0.14);
  const activeInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const liveColor =
    model.tone === "call" ? "#34d399" : model.tone === "approvals" ? primary : "#7BB8F5";

  const open = () => {
    z0Haptics.tick();
    pillRef.current?.measureInWindow((_x, y) => setAnchorY(y));
  };
  const close = () => setAnchorY(null);

  const title =
    model.tone === "call"
      ? gt`Voice session live`
      : model.tone === "approvals"
        ? gt`${status.pendingApprovals} awaiting approval`
        : gt`${status.activeAgents} active threads`;

  return (
    <>
      <Pressable
        ref={pillRef}
        collapsable={false}
        testID="z0-dock-live-activity"
        accessibilityRole="button"
        accessibilityLabel={gt`Live activity island`}
        onPress={open}
        style={({ pressed }) => [
          styles.pill,
          capsuleStyle,
          { opacity: pressed ? 0.8 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] },
        ]}
      >
        <Animated.View style={[styles.liveDot, { backgroundColor: liveColor }, dotStyle]} />
        <Text className="text-[11px] font-t3-semibold tabular-nums" style={{ color: fg }}>
          {model.label}
        </Text>
      </Pressable>

      <Modal transparent visible={anchorY !== null} animationType="fade" onRequestClose={close}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityLabel={gt`Collapse island`}
        />
        {anchorY !== null ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.cardHost,
              { bottom: Math.max(12, window.height - anchorY + 8) },
              side === "left" ? { left: 16 } : { right: 16 },
            ]}
          >
            <View
              testID="z0-island-expanded-card"
              style={[
                styles.card,
                { backgroundColor: cardBg, borderColor: border, borderTopColor: topHighlight },
              ]}
            >
              <View style={styles.header}>
                <Text className="flex-1 text-xs font-t3-semibold" style={{ color: fg }}>
                  {title}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Collapse island`}
                  onPress={close}
                  style={styles.closeBtn}
                >
                  <SymbolView name="xmark" size={13} tintColor={muted} type="monochrome" />
                </Pressable>
              </View>
              <View style={styles.actions}>
                {status.onOpenVoice ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Open live voice`}
                    onPress={() => {
                      close();
                      status.onOpenVoice?.();
                    }}
                    style={[styles.actionBtn, { backgroundColor: primary }]}
                  >
                    <SymbolView
                      name="headphones"
                      size={14}
                      tintColor={activeInk}
                      type="monochrome"
                    />
                    <Text className="text-xs font-t3-semibold" style={{ color: activeInk }}>
                      {gt`Voice`}
                    </Text>
                  </Pressable>
                ) : null}
                {status.onOpenApprovals ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      model.tone === "approvals" ? gt`Review approvals` : gt`Open threads`
                    }
                    onPress={() => {
                      close();
                      status.onOpenApprovals?.();
                    }}
                    style={[
                      styles.actionBtn,
                      {
                        backgroundColor: themeColorWithAlpha(fg, dark ? 0.1 : 0.06),
                        borderWidth: 1,
                        borderColor: border,
                      },
                    ]}
                  >
                    <Text className="text-xs font-t3-semibold" style={{ color: fg }}>
                      {status.pendingApprovals > 0
                        ? gt`Needs You (${status.pendingApprovals})`
                        : gt`View threads`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}
      </Modal>
    </>
  );
});

const styles = StyleSheet.create({
  pill: {
    minHeight: LIVE_ACTIVITY_MIN_TOUCH_DP,
    minWidth: LIVE_ACTIVITY_MIN_TOUCH_DP + 2,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  liveDot: { width: 7, height: 7, borderRadius: 3.5 },
  cardHost: { position: "absolute" },
  card: {
    width: 280,
    borderRadius: 20,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    elevation: 10,
  },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  closeBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", alignItems: "center", gap: 8 },
  actionBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
});
