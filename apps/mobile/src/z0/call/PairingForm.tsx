/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { parsePairingLink, savePairing, type Z0Pairing } from "../pairing";

export function PairingForm({
  onPaired,
  onClose,
}: {
  onPaired(pairing: Z0Pairing): void;
  onClose(): void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const parsed = parsePairingLink(text);
    if (!parsed) {
      setError("That is not a z0live pairing link for a tailnet (https, .ts.net).");
      return;
    }
    void savePairing(parsed).then(() => onPaired(parsed));
  };

  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-input-border"];
  const inputBg = themeVariables["--color-input"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const dangerFg = themeVariables["--color-danger-foreground"];

  return (
    <View style={{ flex: 1, gap: 16, justifyContent: "center" }}>
      <Text className="text-xl font-t3-bold" style={{ color: foreground }}>
        Pair z0live
      </Text>
      <Text style={{ color: muted }}>
        Run `z0live pair t3code` on the desktop and paste the z0live://pair link. It is stored
        encrypted on this device.
      </Text>
      <AppTextInput
        value={text}
        onChangeText={(value) => {
          setText(value);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        placeholder="z0live://pair?url=...&token=..."
        className="rounded-xl border p-3.5"
        style={{
          minHeight: 48,
          backgroundColor: inputBg,
          borderColor: border,
          color: foreground,
        }}
      />
      {error ? <Text style={{ color: dangerFg }}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={submit}
        style={{
          minHeight: 48,
          borderRadius: 999,
          backgroundColor: primary,
          justifyContent: "center",
          paddingHorizontal: 20,
          paddingVertical: 14,
        }}
      >
        <Text className="text-center font-t3-bold" style={{ color: primaryFg }}>
          Pair
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={{ minHeight: 44, justifyContent: "center", padding: 12 }}
      >
        <Text className="text-center" style={{ color: muted }}>
          Cancel
        </Text>
      </Pressable>
    </View>
  );
}
