/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import { useCallback, useState } from "react";

import * as Dialog from "../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../components/ui/ListActionRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { Z0LIVE_ENABLED } from "./flag";
import { clearPairing, loadPairing, type Z0Pairing } from "./pairing";

function pairingHostLabel(origin: string): string {
  const parsed = URL.canParse(origin) ? new URL(origin) : null;
  return parsed?.host ?? origin;
}

export function Z0LiveVoiceSettingsSection() {
  const navigation = useNavigation();
  const [pairing, setPairing] = useState<Z0Pairing | null | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadPairing().then((saved) => {
        if (active) setPairing(saved);
      });
      return () => {
        active = false;
      };
    }, []),
  );

  if (!Z0LIVE_ENABLED) return null;

  const forget = () => {
    Dialog.alert(
      "Forget z0live pairing?",
      "This removes the encrypted z0live pairing token from this device.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Forget",
          style: "destructive",
          onPress: () => {
            void clearPairing().then(() => setPairing(null));
          },
        },
      ],
    );
  };

  return (
    <SettingsSection
      title="Live voice (z0live)"
      footer={
        pairing
          ? `Paired with ${pairingHostLabel(pairing.origin)}. Calls stay live in the background while switching apps or locking the screen.`
          : "Pair with your tailnet z0live broker for continuous duplex voice calls attached to any thread."
      }
    >
      <SettingsActionRow
        icon="mic"
        label={pairing ? "Start live voice call" : "Pair z0live"}
        description={
          pairing === undefined
            ? "Checking pairing…"
            : pairing
              ? pairingHostLabel(pairing.origin)
              : "Paste a z0live://pair link"
        }
        onPress={() => navigation.navigate("Z0Call")}
      />
      {pairing ? (
        <SettingsActionRow
          icon="trash"
          label="Forget z0live pairing"
          tone="danger"
          onPress={forget}
        />
      ) : null}
    </SettingsSection>
  );
}
