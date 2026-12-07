/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import type { HandednessPreference } from "@t3tools/z0-gestures/handedness";
import { View } from "react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { useZ0Handedness } from "../gestures/useZ0Handedness";
import { z0Haptics } from "../gestures/z0Haptics";
import { setZ0VoiceFirst, useZ0VoiceFirst } from "./z0UxPrefsStore";

const HAND_OPTIONS: ReadonlyArray<{
  readonly id: HandednessPreference;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "right",
    label: "Right hand",
    description: "Dock, composer and wheel sit under your right thumb.",
  },
  {
    id: "left",
    label: "Left hand",
    description: "Mirrors dock, FAB, mic, send and the radial wheel.",
  },
  { id: "auto", label: "Auto", description: "Follow the system layout direction." },
];

/** Left/right-handed thumb layout and the opt-in voice-first chat composer. */
export function Z0InteractionSettingsSection() {
  const { preference, setPreference } = useZ0Handedness();
  const voiceFirst = useZ0VoiceFirst();
  return (
    <SettingsSection title="Interaction">
      <View accessibilityRole="radiogroup" testID="z0-handedness-settings">
        {HAND_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.id}
            label={option.label}
            description={option.description}
            selected={preference === option.id}
            separated={index > 0}
            onPress={() => {
              z0Haptics.tick();
              setPreference(option.id);
            }}
          />
        ))}
      </View>
      <SettingsSwitchRow
        icon="mic"
        label="Voice-first chat"
        subtitle="Collapse the chat composer to the orb dock. Off by default: chats open ready to type."
        value={voiceFirst}
        onValueChange={setZ0VoiceFirst}
      />
    </SettingsSection>
  );
}
