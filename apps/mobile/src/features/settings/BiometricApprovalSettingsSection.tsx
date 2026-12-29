/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useEffect, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import {
  enrollFromClipboard,
  isBiometricEnrolled,
  revokeBiometricEnrollment,
  subscribeBiometricEnrollment,
} from "../../z0/BiometricApprovalSheet";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";

export function BiometricApprovalSettingsSection() {
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads and tracks SecureStore biometric approval enrollment state.
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void isBiometricEnrolled()
        .then((next) => {
          if (active) setEnrolled(next);
        })
        .catch(() => {
          if (active) setEnrolled(false);
        });
    };
    refresh();
    const unsub = subscribeBiometricEnrollment(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleEnroll = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const message = await enrollFromClipboard();
      Dialog.alert("Fingerprint approvals", message);
    } catch (error) {
      Dialog.alert(
        "Fingerprint approvals",
        error instanceof Error ? error.message : "Could not enroll from clipboard.",
      );
    }
    setBusy(false);
  };

  const handleRevoke = () => {
    Dialog.alert(
      "Remove fingerprint approvals?",
      "This deletes the device approval key from Secure Store until you enroll again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void revokeBiometricEnrollment();
          },
        },
      ],
    );
  };

  const statusText =
    enrolled === null
      ? "Checking"
      : enrolled
        ? "Enrolled on this device"
        : "Tap to enroll from a copied z0approve:// link";

  return (
    <SettingsSection title="Fingerprint approvals">
      <SettingsRow
        icon="checkmark.shield"
        label={enrolled ? "Re-enroll from clipboard" : "Enroll from clipboard"}
        value={statusText}
        disabled={busy}
        onPress={() => {
          void handleEnroll();
        }}
      />
      {enrolled ? (
        <SettingsRow
          icon="trash"
          label="Remove approval key"
          disabled={busy}
          onPress={handleRevoke}
        />
      ) : null}
    </SettingsSection>
  );
}
