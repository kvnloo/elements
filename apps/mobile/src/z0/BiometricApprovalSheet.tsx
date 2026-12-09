/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { AppState, Modal, Pressable, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { expoBiometricDevice } from "./biometric-device";
import {
  createBiometricGate,
  parseApprovalEnrollLink,
  type ApprovalRequest,
  type BiometricGate,
} from "./biometric-gate";

const POLL_MS = 4_000;
const gate = createBiometricGate(expoBiometricDevice);

/**
 * Mounted once at the app root. While the app is foregrounded and this phone is enrolled, z0live
 * approvals (deploy, merge, tool) slide up as a translucent sheet: one fingerprint tap approves.
 * Outside the app, z0 Controls' BiometricApproveActivity shows the same sheet over any app.
 */
export function BiometricApprovalHost() {
  const [queue, setQueue] = useState<readonly ApprovalRequest[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the broker only while foregrounded and enrolled.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      if (stopped || AppState.currentState !== "active") return;
      try {
        setQueue(await gate.pending());
      } catch {
        /* broker unreachable: nothing to show; requests expire and fail closed */
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    const start = () =>
      void gate.isEnrolled().then((enrolled) => {
        if (enrolled) void tick();
      });
    start();
    const sub = AppState.addEventListener("change", (next) => {
      clearTimeout(timer);
      if (next === "active") start();
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      sub.remove();
    };
  }, []);
  const request = queue[0];
  if (!request) return null;
  return (
    <BiometricApprovalSheet
      gate={gate}
      request={request}
      onDone={() => setQueue((rest) => rest.filter((item) => item.id !== request.id))}
    />
  );
}

function BiometricApprovalSheet({
  gate: approvals,
  request,
  onDone,
}: {
  readonly gate: BiometricGate;
  readonly request: ApprovalRequest;
  readonly onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [left, setLeft] = useState(() => secondsLeft(request));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-second countdown to the broker's 60 s expiry.
  useEffect(() => {
    const timer = setInterval(() => setLeft(secondsLeft(request)), 1_000);
    return () => clearInterval(timer);
  }, [request]);
  const settle = async (run: () => Promise<{ status: string }>) => {
    setBusy(true);
    const note = await run().then(
      (out) => {
        setTimeout(onDone, 600);
        return out.status === "approved"
          ? "Approved"
          : out.status === "expired"
            ? "Expired"
            : "Denied";
      },
      (error: unknown) => (error instanceof Error ? error.message : "Approval failed"),
    );
    setNote(note);
    setBusy(false);
  };
  // Backdrop tap / back = deny: dismissing never approves.
  const deny = () => void settle(() => approvals.deny(request, "dismissed"));
  return (
    <Modal transparent animationType="slide" statusBarTranslucent onRequestClose={deny}>
      <Pressable
        className="flex-1 justify-end bg-black/30"
        onPress={deny}
        accessibilityLabel="Deny"
      >
        <Pressable
          className="m-3 gap-3 rounded-[24px] border border-border bg-card-alt p-5"
          onPress={() => undefined}
        >
          <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
            {request.kind} · {left > 0 ? `${left}s` : "expired"}
          </Text>
          <Text className="font-t3-bold text-lg text-foreground">{request.title}</Text>
          {request.detail ? (
            <Text numberOfLines={4} className="text-sm text-foreground-secondary">
              {request.detail}
            </Text>
          ) : null}
          {note ? <Text className="text-sm text-foreground">{note}</Text> : null}
          <View className="flex-row gap-2">
            <Button
              label="Approve with fingerprint"
              tone="primary"
              loading={busy}
              disabled={left <= 0}
              onPress={() => void settle(() => approvals.approve(request))}
            />
            <Button label="Deny" tone="secondary" disabled={busy} onPress={deny} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Zero typing: copy the `z0live approvals enroll` link on the desktop (universal clipboard), tap once. */
export async function enrollFromClipboard(): Promise<string> {
  const text = await Clipboard.getStringAsync();
  if (!parseApprovalEnrollLink(text))
    throw new Error("No z0approve://enroll link on the clipboard.");
  const out = await gate.enroll(text);
  return `Enrolled (${out.assurance}).`;
}

function secondsLeft(request: ApprovalRequest) {
  return Math.max(0, Math.ceil(request.expires_at - Date.now() / 1000));
}
