import type { EnvironmentId } from "@t3tools/contracts";
import { detectUxComplaint } from "@t3tools/z0-gestures/ux-feedback";
import { useGT } from "gt-react-native";
import { memo, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown, ReduceMotion } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useStartTriage } from "../../features/triage/useStartTriage";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { addUxFeedbackItem, recordUxPromptDecline, uxFeedbackStore } from "./uxFeedbackStore";

/**
 * Frictionless, opt-out-safe prompt chip shown above the thread composer when the user mentions
 * an app UX/UI issue. Offers 1-tap `Triage` or `Save` (anonymized), and permanently stops
 * asking (`proactivePromptEnabled = false`) if the user says No thanks more than once.
 */
export const UxFeedbackPromptChip = memo(function UxFeedbackPromptChip({
  latestUserMessageId,
  latestUserMessageText,
  environmentId,
  screen,
}: {
  readonly latestUserMessageId: string | null;
  readonly latestUserMessageText: string | null;
  readonly environmentId: EnvironmentId;
  readonly screen: string;
}) {
  const gt = useGT();
  const startTriage = useStartTriage();
  const state = uxFeedbackStore.useStore((s) => s);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [savedNotice, setSavedNotice] = useState(false);

  const complaint = useMemo(
    () => (latestUserMessageText ? detectUxComplaint(latestUserMessageText) : null),
    [latestUserMessageText],
  );

  if (
    !state.analyticsEnabled ||
    !state.proactivePromptEnabled ||
    !latestUserMessageId ||
    !complaint ||
    dismissedIds.has(latestUserMessageId)
  ) {
    return null;
  }

  const cardBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161816" : "#f4f3ee");
  const primary = flattenThemeColor(theme["--color-primary"], cardBg);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, dark ? 0.18 : 0.12);
  const primaryInk = themeColorWithContrast(theme["--color-primary-foreground"], primary, 4.5);

  const dismissCurrent = () => {
    setDismissedIds((prev) => new Set(prev).add(latestUserMessageId));
  };

  return (
    <Animated.View
      entering={FadeInDown.duration(150).reduceMotion(ReduceMotion.System)}
      exiting={FadeOutDown.duration(120).reduceMotion(ReduceMotion.System)}
      testID="z0-ux-feedback-chip"
      style={[
        styles.card,
        {
          backgroundColor: cardBg,
          borderColor: border,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <SymbolView name="bolt.circle" size={14} tintColor={primary} type="monochrome" />
        <Text className="flex-1 text-xs font-t3-semibold" style={{ color: fg }}>
          {savedNotice
            ? gt`Saved anonymized note in Settings → UX Feedback`
            : gt`Submit anonymized UX feedback or triage this issue?`}
        </Text>
      </View>

      {!savedNotice ? (
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Triage UX issue now`}
            onPress={() => {
              z0Haptics.tick();
              dismissCurrent();
              void startTriage(environmentId);
            }}
            style={[styles.btn, { backgroundColor: primary }]}
          >
            <Text className="text-xs font-t3-semibold" style={{ color: primaryInk }}>
              {gt`Triage`}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Save anonymized feedback for Settings`}
            onPress={() => {
              z0Haptics.tick();
              addUxFeedbackItem({
                rawText: complaint.summary,
                screen,
                category: complaint.category,
              });
              setSavedNotice(true);
              setTimeout(() => {
                dismissCurrent();
                setSavedNotice(false);
              }, 1200);
            }}
            style={[
              styles.btn,
              {
                backgroundColor: themeColorWithAlpha(fg, dark ? 0.08 : 0.05),
                borderWidth: 1,
                borderColor: border,
              },
            ]}
          >
            <Text className="text-xs font-t3-medium" style={{ color: fg }}>
              {gt`Save`}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Decline UX feedback prompt`}
            onPress={() => {
              z0Haptics.tick();
              recordUxPromptDecline();
              dismissCurrent();
            }}
            style={[styles.btn, styles.quietBtn]}
          >
            <Text className="text-xs font-t3-medium" style={{ color: muted }}>
              {state.declineCount >= 1 ? gt`No (stop asking)` : gt`No thanks`}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginBottom: 6,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  btn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  quietBtn: {
    paddingHorizontal: 10,
  },
});
