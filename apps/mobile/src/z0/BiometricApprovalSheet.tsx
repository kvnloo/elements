/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { expoBiometricDevice } from "./biometric-device";
import {
  isApprovalSubmissionUncertainError,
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
  const dismissedRef = useRef<Map<string, number>>(new Map());
  const dismissRequest = useCallback((id: string, expiresAt: number) => {
    dismissedRef.current.set(id, expiresAt);
    setQueue((rest) => rest.filter((item) => item.id !== id));
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the broker only while foregrounded and enrolled.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let generation = 0;
    const tick = async (runId: number) => {
      if (stopped || runId !== generation || AppState.currentState !== "active") return;
      const nowSec = Date.now() / 1000;
      for (const [id, expiresAt] of dismissedRef.current) {
        if (expiresAt <= nowSec) dismissedRef.current.delete(id);
      }
      /* broker unreachable: prune expired locally so an offline modal never sticks */
      const pending = await gate.pending().catch(() => null);
      if (!stopped && runId === generation) {
        if (pending !== null) {
          setQueue(
            pending.filter((item) => secondsLeft(item) > 0 && !dismissedRef.current.has(item.id)),
          );
        } else {
          setQueue((current) => {
            const active = current.filter(
              (item) => secondsLeft(item) > 0 && !dismissedRef.current.has(item.id),
            );
            return active.length === current.length ? current : active;
          });
        }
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
        else {
          dismissedRef.current.clear();
          setQueue([]);
        }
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
      key={request.id}
      gate={gate}
      request={request}
      onDone={dismissRequest}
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
  readonly onDone: (id: string, expiresAt: number) => void;
}) {
  const [phase, setPhase] = useState<"idle" | "authenticating" | "submitting">("idle");
  const [settled, setSettled] = useState(false);
  const [uncertain, setUncertain] = useState(() => approvals.isSubmissionUncertain(request.id));
  const [note, setNote] = useState<string | null>(null);
  const [left, setLeft] = useState(() => secondsLeft(request));
  const mountedRef = useRef(true);
  const dismissedRef = useRef(false);
  const phaseRef = useRef<"idle" | "authenticating" | "submitting">("idle");
  const settledRef = useRef(false);
  const uncertainRef = useRef(approvals.isSubmissionUncertain(request.id));
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime for async settlement timers.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(dismissTimerRef.current);
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one-second countdown to the broker's 60 s expiry, dismissing locally once expired.
  useEffect(() => {
    const check = () => {
      const remaining = secondsLeft(request);
      setLeft(remaining);
      if (remaining <= 0 && !dismissedRef.current) {
        dismissedRef.current = true;
        clearTimeout(dismissTimerRef.current);
        onDone(request.id, request.expires_at);
      }
    };
    check();
    const timer = setInterval(check, 1_000);
    return () => clearInterval(timer);
  }, [onDone, request]);
  const approve = async () => {
    if (
      phaseRef.current !== "idle" ||
      settledRef.current ||
      dismissedRef.current ||
      uncertainRef.current
    )
      return;
    phaseRef.current = "authenticating";
    setPhase("authenticating");
    const resultNote = await approvals
      .approve(request, {
        onPhaseChange: (nextPhase) => {
          phaseRef.current = nextPhase;
          if (mountedRef.current && !dismissedRef.current) {
            setPhase(nextPhase);
          }
        },
      })
      .then(
        (out) => {
          settledRef.current = true;
          if (mountedRef.current && !dismissedRef.current) {
            setSettled(true);
          }
          dismissTimerRef.current = setTimeout(() => {
            if (mountedRef.current && !dismissedRef.current) {
              dismissedRef.current = true;
              onDone(request.id, request.expires_at);
            }
          }, 600);
          return out.status === "approved"
            ? "Approved"
            : out.status === "expired"
              ? "Expired"
              : "Denied";
        },
        (error: unknown) => {
          if (
            isApprovalSubmissionUncertainError(error) ||
            approvals.isSubmissionUncertain(request.id)
          ) {
            uncertainRef.current = true;
            if (mountedRef.current && !dismissedRef.current) {
              setUncertain(true);
            }
          }
          return error instanceof Error ? error.message : "Approval failed";
        },
      );
    phaseRef.current = "idle";
    if (!mountedRef.current || dismissedRef.current) return;
    setNote(resultNote);
    setPhase("idle");
  };
  // Before submission, Deny cancels any in-flight biometric prompt and notifies the broker.
  // Once submitted, settled, or uncertain after a lost broker response, offer local dismissal only.
  const dismissOnly = phase === "submitting" || settled || uncertain;
  const denyOrDismiss = () => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    clearTimeout(dismissTimerRef.current);
    if (
      phaseRef.current !== "submitting" &&
      !settledRef.current &&
      !uncertainRef.current &&
      !approvals.isSubmissionUncertain(request.id)
    ) {
      void approvals.deny(request, "dismissed").catch(() => undefined);
    }
    onDone(request.id, request.expires_at);
  };
  return (
    <Modal transparent animationType="slide" statusBarTranslucent onRequestClose={denyOrDismiss}>
      <Pressable
        className="flex-1 justify-end bg-black/30"
        onPress={denyOrDismiss}
        accessibilityLabel={dismissOnly ? "Dismiss" : "Deny"}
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
              loading={phase !== "idle"}
              disabled={left <= 0 || phase !== "idle" || settled || uncertain}
              onPress={() => void approve()}
            />
            <Button
              label={dismissOnly ? "Dismiss" : "Deny"}
              tone="secondary"
              onPress={denyOrDismiss}
            />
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
