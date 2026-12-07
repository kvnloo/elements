/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import type { ProviderApprovalDecision, RuntimeRequestId } from "@t3tools/contracts";

export type BiometricOutcome = "success" | "cancelled" | "failed" | "unavailable";

/** A gate prompts the device's biometric or screen lock; Agent 6's `biometric-gate` can replace it. */
export interface ApprovalGate {
  readonly canAuthenticate: () => boolean;
  readonly authenticate: (title: string) => Promise<BiometricOutcome>;
}

let approvalGateOverride: ApprovalGate | null = null;

/** `biometric-gate` (Opus 6/10) registers its Keystore-backed gate here; returns the unregister. */
export function registerApprovalGate(gate: ApprovalGate): () => void {
  approvalGateOverride = gate;
  return () => {
    if (approvalGateOverride === gate) approvalGateOverride = null;
  };
}

export function resolveApprovalGate(fallback: ApprovalGate): ApprovalGate {
  return approvalGateOverride ?? fallback;
}

export interface SwipeApproval {
  readonly requestId: RuntimeRequestId;
  readonly responseCapability: "live" | "not_resumable";
}

export type SwipeApproveResult =
  | "approved"
  | "cancelled"
  | "failed"
  | "no-lock"
  | "not-live"
  | "nothing-pending"
  | "send-failed";

/**
 * Swipe-to-approve never approves without a fresh biometric (or device-lock) pass: no enrolled
 * lock means no swipe approval, and the on-card buttons stay the path.
 */
export async function approveWithBiometric(input: {
  readonly approval: SwipeApproval | null;
  readonly gate: ApprovalGate;
  readonly title: string;
  /** Resolves true once the server accepted the decision. */
  readonly respond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<boolean>;
}): Promise<SwipeApproveResult> {
  const { approval, gate } = input;
  if (approval === null) return "nothing-pending";
  if (approval.responseCapability !== "live") return "not-live";
  if (!gate.canAuthenticate()) return "no-lock";
  const outcome = await gate.authenticate(input.title).catch((): BiometricOutcome => "failed");
  if (outcome === "unavailable") return "no-lock";
  if (outcome !== "success") return outcome;
  const sent = await input.respond(approval.requestId, "accept").catch(() => false);
  return sent ? "approved" : "send-failed";
}

/** Matches the cross-surface attention schema owned by `surface-sync` (Opus 5/10). */
export interface CastTarget {
  readonly surface: "ripple";
  readonly environment_id: string;
  readonly thread_id: string;
  readonly pr_url?: string;
  readonly repo?: string;
}

export type CastResult = "cast" | "unavailable" | "failed";
export type CastHandler = (target: CastTarget) => Promise<boolean>;

let castHandler: CastHandler | null = null;
const castListeners = new Set<() => void>();

function setCastHandler(next: CastHandler | null) {
  castHandler = next;
  for (const listener of castListeners) listener();
}

/** `surface-sync` registers `castToRipple` here; returns the unregister function. */
export function registerCastHandler(handler: CastHandler): () => void {
  setCastHandler(handler);
  return () => {
    if (castHandler === handler) setCastHandler(null);
  };
}

export function subscribeCastHandler(listener: () => void): () => void {
  castListeners.add(listener);
  return () => castListeners.delete(listener);
}

export function castAvailable(): boolean {
  return castHandler !== null;
}

export async function castToRipple(target: CastTarget): Promise<CastResult> {
  const handler = castHandler;
  if (handler === null) return "unavailable";
  const ok = await handler(target).catch(() => false);
  return ok ? "cast" : "failed";
}

export function swipeApproveReceipt(result: SwipeApproveResult): string | null {
  switch (result) {
    case "approved":
      return "Approved";
    case "no-lock":
      return "Set a fingerprint or screen lock to approve by swipe";
    case "not-live":
      return "This request can't be answered from here";
    case "failed":
      return "Fingerprint didn't match";
    case "send-failed":
      return "Approval didn't send";
    default:
      return null;
  }
}

export function castReceipt(result: CastResult): string {
  return result === "cast"
    ? "Cast to Ripple"
    : result === "unavailable"
      ? "Ripple isn't connected"
      : "Cast failed";
}
