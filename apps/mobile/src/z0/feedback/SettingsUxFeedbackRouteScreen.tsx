import {
  anonymizeUxFeedback,
  buildUxFeedbackIssueUrl,
  formatUxFeedbackDigest,
} from "@t3tools/z0-gestures/ux-feedback";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Linking, Pressable, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { solidButtonColors } from "../../lib/themeInk";
import { z0Haptics } from "../gestures/z0Haptics";
import {
  addUxFeedbackItem,
  clearUxFeedbackItems,
  removeUxFeedbackItem,
  setUxAnalyticsEnabled,
  setUxProactivePromptEnabled,
  uxFeedbackStore,
} from "./uxFeedbackStore";

export function SettingsUxFeedbackRouteScreen() {
  const gt = useGT();
  const state = uxFeedbackStore.useStore((s) => s);
  const [draftNote, setDraftNote] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const { themeVariables: theme, themeAppearance } = useAppearancePreferences();
  const dark = themeAppearance === "dark";

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const primary = flattenThemeColor(theme["--color-primary"], screenBg);
  const fg = theme["--color-foreground"];
  const muted = theme["--color-foreground-muted"];
  const border = themeColorWithAlpha(fg, dark ? 0.16 : 0.12);
  const cardBg = theme["--color-grouped-card"];
  const activeBtn = solidButtonColors(theme, dark, true);
  const idleBtn = solidButtonColors(theme, dark, false);
  const saveEnabled = draftNote.trim().length > 0 && state.analyticsEnabled;
  const submitEnabled = state.items.length > 0;
  const saveBtn = saveEnabled ? activeBtn : idleBtn;
  const submitBtn = submitEnabled ? activeBtn : idleBtn;

  const sanitizedPreview = draftNote.trim() ? anonymizeUxFeedback(draftNote) : "";

  const handleSaveManualNote = () => {
    if (!draftNote.trim()) return;
    z0Haptics.tick();
    const added = addUxFeedbackItem({
      rawText: draftNote,
      screen: "Settings",
      category: "other",
    });
    if (added) {
      setDraftNote("");
      setStatusMessage(gt`Saved anonymized UX note.`);
    } else {
      setStatusMessage(gt`Enable UX analytics above to save notes.`);
    }
  };

  const handleSubmitAll = () => {
    if (state.items.length === 0) return;
    z0Haptics.tick();
    const url = buildUxFeedbackIssueUrl(state.items);
    void Linking.openURL(url).then(() => {
      clearUxFeedbackItems();
      setStatusMessage(gt`Opened GitHub issue draft with anonymized feedback.`);
    });
  };

  const handleCopyDigest = () => {
    z0Haptics.tick();
    void Clipboard.setStringAsync(formatUxFeedbackDigest(state.items)).then(() => {
      setStatusMessage(gt`Copied anonymized digest to clipboard.`);
    });
  };

  return (
    <SettingsScreen title={gt`UX Feedback & Analytics`}>
      <ScrollView className="flex-1" contentContainerClassName="gap-5 px-4 pb-10 pt-3">
        <SettingsSection title={gt`Privacy & Opt-Out`}>
          <View className="px-4 pt-3 pb-1">
            <Text className="text-xs leading-5" style={{ color: muted }}>
              {gt`All notes stay 100% local on this device until you tap Submit. Home directories, emails, IP addresses, API tokens, UUIDs, and hex hashes are stripped automatically before storage.`}
            </Text>
          </View>
          <SettingsSwitchRow
            label={gt`Collect anonymized UX notes`}
            subtitle={gt`Store UI/UX issues locally for one-tap batch submission`}
            value={state.analyticsEnabled}
            onValueChange={setUxAnalyticsEnabled}
          />
          <SettingsSwitchRow
            label={gt`Proactive agent prompts`}
            subtitle={
              state.declineCount >= 2 && !state.proactivePromptEnabled
                ? gt`Auto-muted after declining twice; toggle on anytime`
                : gt`Ask when you mention a UI/UX snag (auto-mutes after 2 declines)`
            }
            value={state.proactivePromptEnabled}
            onValueChange={setUxProactivePromptEnabled}
          />
        </SettingsSection>

        <SettingsSection title={gt`Add Anonymized UX Note`}>
          <View className="gap-3 px-4 py-3">
            <TextInput
              value={draftNote}
              onChangeText={(text) => {
                setDraftNote(text);
                if (statusMessage) setStatusMessage(null);
              }}
              placeholder={gt`Describe a UI glitch, reach issue, or UX improvement`}
              placeholderTextColor={muted}
              multiline
              style={[
                styles.input,
                {
                  color: fg,
                  borderColor: border,
                  backgroundColor: cardBg,
                },
              ]}
            />
            {sanitizedPreview ? (
              <Text className="text-xs" style={{ color: muted }}>
                {gt`Stored as: "${sanitizedPreview}"`}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Save UX note`}
              disabled={!draftNote.trim() || !state.analyticsEnabled}
              onPress={handleSaveManualNote}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: saveBtn.background,
                  opacity: pressed && saveEnabled ? 0.8 : 1,
                },
              ]}
            >
              <Text className="text-sm font-t3-semibold" style={{ color: saveBtn.foreground }}>
                {gt`Save to Local Queue`}
              </Text>
            </Pressable>
          </View>
        </SettingsSection>

        <SettingsSection title={gt`Queued Feedback (${state.items.length})`}>
          <View className="gap-3 px-4 py-3">
            {statusMessage ? (
              <Text className="text-xs font-t3-medium" style={{ color: primary }}>
                {statusMessage}
              </Text>
            ) : null}

            {state.items.length === 0 ? (
              <Text className="py-2 text-sm" style={{ color: muted }}>
                {gt`No queued UX notes yet.`}
              </Text>
            ) : (
              state.items.map((item) => (
                <View
                  key={item.id}
                  style={[styles.itemRow, { borderColor: border, backgroundColor: cardBg }]}
                >
                  <View className="flex-1 gap-1">
                    <Text
                      className="text-[11px] font-t3-semibold uppercase"
                      style={{ color: primary }}
                    >
                      {item.category} · {item.screen}
                    </Text>
                    <Text className="text-sm" style={{ color: fg }}>
                      {item.text}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Delete note`}
                    onPress={() => removeUxFeedbackItem(item.id)}
                    style={styles.deleteBtn}
                  >
                    <SymbolView name="trash" size={16} tintColor={muted} type="monochrome" />
                  </Pressable>
                </View>
              ))
            )}

            <View className="flex-row gap-2 pt-1">
              <Pressable
                testID="z0-ux-submit-all"
                accessibilityRole="button"
                accessibilityLabel={gt`Submit all anonymized UX feedback`}
                disabled={state.items.length === 0}
                onPress={handleSubmitAll}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    flex: 1,
                    backgroundColor: submitBtn.background,
                    opacity: pressed && submitEnabled ? 0.82 : 1,
                  },
                ]}
              >
                <Text className="text-sm font-t3-semibold" style={{ color: submitBtn.foreground }}>
                  {gt`Submit All (${state.items.length}) Anonymized`}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Copy digest`}
                disabled={state.items.length === 0}
                onPress={handleCopyDigest}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    borderColor: border,
                    opacity: state.items.length === 0 ? 0.42 : pressed ? 0.78 : 1,
                  },
                ]}
              >
                <SymbolView name="doc.on.doc" size={16} tintColor={fg} type="monochrome" />
              </Pressable>
            </View>
          </View>
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 84,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    textAlignVertical: "top",
  },
  primaryBtn: {
    minHeight: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  secondaryBtn: {
    minWidth: 46,
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  deleteBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
