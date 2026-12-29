/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import * as Clipboard from "expo-clipboard";
import { useEffect, useRef, useState } from "react";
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
const enrollmentListeners = new Set<() => void>();

function notifyEnrollmentChanged() {
  for (const listener of enrollmentListeners) listener();
}

export function subscribeBiometricEnrollment(listener: () => void) {
  enrollmentListeners.add(listener);
  return () => {
    enrollmentListeners.delete(listener);
  };
}

export function isBiometricEnrolled(): Promise<boolean> {
  return gate.isEnrolled();
}

export async function revokeBiometricEnrollment(): Promise<void> {
  await gate.unenroll();
  notifyEnrollmentChanged();
}

/**
 * Mounted once at the app root. While the app is foregrounded and this phone is enrolled, z0live
 * approvals (deploy, merge, tool) slide up as a translucent sheet: one fingerprint tap approves.
 */
export function BiometricApprovalHost() {
  const [queue, setQueue] = useState<readonly ApprovalRequest[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the broker only while foregrounded and enrolled.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let generation = 0;
    const tick = async (runId: number) => {
      if (stopped || runId !== generation || AppState.currentState !== "active") return;
      /* broker unreachable: nothing to show; requests expire and fail closed */
      const pending = await gate.pending().catch(() => null);
      if (pending !== null && !stopped && runId === generation) setQueue(pending);
      if (!stopped && runId === generation) {
        timer = setTimeout(() => void tick(runId), POLL_MS);
      }
    };
    const restart = () => {
      clearTimeout(timer);
      generation = generation + 1;
      const runId = generation;
      void gate.isEnrolled().then((enrolled) => {
        if (stopped || runId !== generation) return;
        if (enrolled) void tick(runId);
        else setQueue([]);
      });
    };
    restart();
    const appStateSub = AppState.addEventListener("change", (next) => {
      clearTimeout(timer);
      if (next === "active") restart();
    });
    const enrollSub = subscribeBiometricEnrollment(restart);
    return () => {
      stopped = true;
      clearTimeout(timer);
      appStateSub.remove();
      enrollSub();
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
  const mountedRef = useRef(true);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime for async settlement timers.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(dismissTimerRef.current);
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-second countdown to the broker's 60 s expiry.
  useEffect(() => {
    const timer = setInterval(() => setLeft(secondsLeft(request)), 1_000);
    return () => clearInterval(timer);
  }, [request]);
  const settle = async (run: () => Promise<{ status: string }>) => {
    if (busy) return;
    setBusy(true);
    const resultNote = await run().then(
      (out) => {
        dismissTimerRef.current = setTimeout(() => {
          if (mountedRef.current) onDone();
        }, 600);
        return out.status === "approved"
          ? "Approved"
          : out.status === "expired"
            ? "Expired"
            : "Denied";
      },
      (error: unknown) => (error instanceof Error ? error.message : "Approval failed"),
    );
    if (!mountedRef.current) return;
    setNote(resultNote);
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
  notifyEnrollmentChanged();
  return `Enrolled (${out.assurance}).`;
}

function secondsLeft(request: ApprovalRequest) {
  return Math.max(0, Math.ceil(request.expires_at - Date.now() / 1000));
}
