import { p256 } from "@noble/curves/p256";
import { sha256 } from "@noble/hashes/sha256";

/**
 * z0live fingerprint approvals. The P-256 key is SecureStore `requireAuthentication` (strong
 * biometric per read), so releasing it is the prompt; the broker sees only the public key.
 * Fails closed: cancel, lockout, timeout or expiry never approve.
 */

export const BIOMETRIC_STRONG = 3;
const RECORD_KEY = "t3code.z0live.approvals.v1";
const PRIVATE_KEY = "t3code.z0live.approvals.key.v1";
// RFC 5480 SubjectPublicKeyInfo prefix for id-ecPublicKey + prime256v1, before the 65-byte point.
const SPKI_P256 = Uint8Array.from([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
  0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
]);

export interface ApprovalRequest {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly detail: string;
  /** Exact UTF-8 text to sign; binds id, nonce, action digest and expiry. */
  readonly challenge: string;
  /** Unix seconds. */
  readonly expires_at: number;
}

export type ApprovalOutcome =
  | { readonly status: "approved" }
  | { readonly status: "denied"; readonly reason: string }
  | { readonly status: "expired" };

export type ApprovalPhase = "authenticating" | "submitting";

export interface ApproveOptions {
  readonly onPhaseChange?: (phase: ApprovalPhase) => void;
}

const BROKER_HTTP_ERROR_TAG = "BrokerHttpError" as const;
const APPROVAL_SUBMISSION_UNCERTAIN_TAG = "ApprovalSubmissionUncertainError" as const;

type BrokerHttpError = Error & {
  readonly _tag: typeof BROKER_HTTP_ERROR_TAG;
  readonly status: number;
};

export type ApprovalSubmissionUncertainError = Error & {
  readonly _tag: typeof APPROVAL_SUBMISSION_UNCERTAIN_TAG;
};

function createBrokerHttpError(detail: string, status: number): BrokerHttpError {
  return Object.assign(new Error(detail), {
    name: BROKER_HTTP_ERROR_TAG,
    _tag: BROKER_HTTP_ERROR_TAG,
    status,
  });
}

function isBrokerHttpError(error: unknown): error is BrokerHttpError {
  return (
    error instanceof Error &&
    (error as Partial<BrokerHttpError>)._tag === BROKER_HTTP_ERROR_TAG &&
    typeof (error as Partial<BrokerHttpError>).status === "number"
  );
}

export function createApprovalSubmissionUncertainError(
  detail?: string,
): ApprovalSubmissionUncertainError {
  return Object.assign(
    new Error(
      detail ??
        "Approval sent, but confirmation was lost. Dismiss and check broker status before retrying.",
    ),
    {
      name: APPROVAL_SUBMISSION_UNCERTAIN_TAG,
      _tag: APPROVAL_SUBMISSION_UNCERTAIN_TAG,
    },
  );
}

export function isApprovalSubmissionUncertainError(
  error: unknown,
): error is ApprovalSubmissionUncertainError {
  return (
    error instanceof Error &&
    (error as Partial<ApprovalSubmissionUncertainError>)._tag === APPROVAL_SUBMISSION_UNCERTAIN_TAG
  );
}

function isDefiniteBrokerRejection(error: unknown): boolean {
  return (
    isBrokerHttpError(error) && error.status >= 400 && error.status < 500 && error.status !== 408
  );
}

/** The two native seams: capability probe (expo-local-authentication) and the gated vault (SecureStore). */
export interface BiometricDevice {
  capability(): Promise<{ hasHardware: boolean; isEnrolled: boolean; level: number }>;
  vault: {
    /** `gate` set = read requires a strong biometric now (BiometricPrompt); throws on cancel/fail. */
    get(key: string, gate?: { prompt: string }): Promise<string | null>;
    set(key: string, value: string, gated: boolean): Promise<void>;
    remove(key: string): Promise<void>;
  };
}

interface Enrolment {
  readonly origin: string;
  readonly token: string;
  readonly keyId: string;
  readonly keyAlias?: string;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function parseApprovalEnrollLink(
  input: string,
): { origin: string; code: string; label: string } | null {
  let link: URL;
  try {
    link = new URL(input.trim());
  } catch {
    return null;
  }
  if (link.protocol !== "z0approve:" || link.hostname !== "enroll") return null;
  const code = link.searchParams.get("code")?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(code)) return null;
  let origin: URL;
  try {
    origin = new URL(link.searchParams.get("url") ?? "");
  } catch {
    return null;
  }
  const tailnet = origin.hostname.endsWith(".ts.net") && origin.hostname.length > ".ts.net".length;
  if (origin.protocol !== "https:" || !tailnet || origin.username || origin.password) return null;
  if (origin.pathname !== "/" || origin.search || origin.hash) return null;
  const label = (link.searchParams.get("label") ?? "phone").slice(0, 80);
  return { origin: origin.origin, code, label };
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (h) => parseInt(h, 16));

export function createBiometricGate(
  device: BiometricDevice,
  fetcher: Fetch = fetch,
  now = Date.now,
) {
  const load = async (): Promise<Enrolment | null> => {
    const raw = await device.vault.get(RECORD_KEY);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<Enrolment>;
      return typeof value.origin === "string" &&
        typeof value.token === "string" &&
        typeof value.keyId === "string"
        ? {
            origin: value.origin,
            token: value.token,
            keyId: value.keyId,
            ...(typeof value.keyAlias === "string" ? { keyAlias: value.keyAlias } : {}),
          }
        : null;
    } catch {
      return null;
    }
  };

  const parseApprovalRequest = (value: unknown): ApprovalRequest | null => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    if (
      typeof item.id !== "string" ||
      item.id.length === 0 ||
      typeof item.kind !== "string" ||
      typeof item.title !== "string" ||
      typeof item.detail !== "string" ||
      typeof item.challenge !== "string" ||
      typeof item.expires_at !== "number" ||
      !Number.isFinite(item.expires_at)
    ) {
      return null;
    }
    return {
      id: item.id,
      kind: item.kind,
      title: item.title,
      detail: item.detail,
      challenge: item.challenge,
      expires_at: item.expires_at,
    };
  };

  const call = async (
    enrolment: Pick<Enrolment, "origin"> & { token?: string },
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> => {
    const response = await fetcher(`${enrolment.origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        ...(enrolment.token ? { authorization: `Bearer ${enrolment.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => null);
      const detail =
        errorData !== null &&
        typeof errorData === "object" &&
        !Array.isArray(errorData) &&
        typeof (errorData as Record<string, unknown>).error === "string"
          ? ((errorData as Record<string, unknown>).error as string)
          : `z0live refused (${response.status})`;
      throw createBrokerHttpError(detail, response.status);
    }
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new Error("Invalid response from z0live broker.");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid response from z0live broker.");
    }
    return parsed as Record<string, unknown>;
  };

  const decide = async (enrolment: Enrolment, id: string, body: Record<string, string>) =>
    call(enrolment, `/v1/approvals/${encodeURIComponent(id)}/decide`, body);

  interface InFlightDecision {
    phase: ApprovalPhase;
    cancelled: boolean;
    cancelReason: string | null;
    denyPromise: Promise<ApprovalOutcome> | null;
    settled: Promise<ApprovalOutcome>;
  }

  const inFlight = new Map<string, InFlightDecision>();
  const uncertainSubmissions = new Map<string, number>();

  const pruneUncertain = () => {
    const nowMs = now();
    for (const [id, expiresAt] of uncertainSubmissions) {
      if (nowMs >= expiresAt * 1000) uncertainSubmissions.delete(id);
    }
  };

  const submitDecision = async (
    enrolment: Enrolment,
    request: ApprovalRequest,
    body: Record<string, string>,
  ): Promise<void> => {
    try {
      await decide(enrolment, request.id, body);
    } catch (error) {
      if (!isDefiniteBrokerRejection(error)) {
        uncertainSubmissions.set(request.id, request.expires_at);
        throw createApprovalSubmissionUncertainError(
          body.decision === "approve"
            ? undefined
            : "Denial sent, but confirmation was lost. Dismiss and check broker status before retrying.",
        );
      }
      throw error;
    }
  };

  return {
    isSubmissionUncertain(requestId: string): boolean {
      pruneUncertain();
      return uncertainSubmissions.has(requestId);
    },

    async isEnrolled() {
      return (await load()) !== null;
    },

    async unenroll(): Promise<void> {
      uncertainSubmissions.clear();
      const current = await load();
      const keys = new Set<string>([RECORD_KEY, PRIVATE_KEY]);
      if (current?.keyAlias) keys.add(current.keyAlias);
      await Promise.all([...keys].map((key) => device.vault.remove(key)));
    },

    /** Zero typing: the desktop's QR/NFC/adb link carries a one-time code; the key never leaves the phone. */
    async enroll(link: string): Promise<{ keyId: string; assurance: string }> {
      const parsed = parseApprovalEnrollLink(link);
      if (!parsed) throw new Error("That is not a z0live approvals enrol link for a tailnet.");
      const cap = await device.capability();
      if (!cap.hasHardware || !cap.isEnrolled || cap.level < BIOMETRIC_STRONG)
        throw new Error("Enrol a fingerprint on this phone first (strong biometric required).");
      const previous = await load();
      const stagedKey = `${PRIVATE_KEY}.${hex(p256.utils.randomPrivateKey().slice(0, 8))}`;
      const secret = p256.utils.randomPrivateKey();
      let committed = false;
      try {
        await device.vault.set(stagedKey, hex(secret), true);
        const spki = new Uint8Array(SPKI_P256.length + 65);
        spki.set(SPKI_P256);
        spki.set(p256.getPublicKey(secret, false), SPKI_P256.length);
        const out = await call(parsed, "/v1/approvals/enroll", {
          code: parsed.code,
          public_key: b64(spki),
          label: parsed.label,
          assurance: "keystore-wrapped",
          platform: "android",
        });
        if (typeof out.token !== "string" || typeof out.key_id !== "string")
          throw new Error("z0live enrol failed");
        await device.vault.set(
          RECORD_KEY,
          JSON.stringify({
            origin: parsed.origin,
            token: out.token,
            keyId: out.key_id,
            keyAlias: stagedKey,
          }),
          false,
        );
        committed = true;
        const previousKey = previous?.keyAlias ?? PRIVATE_KEY;
        if (previousKey !== stagedKey) {
          await device.vault.remove(previousKey).catch(() => undefined);
        }
        return { keyId: out.key_id, assurance: String(out.assurance) };
      } catch (error) {
        if (!committed) await device.vault.remove(stagedKey).catch(() => undefined);
        throw error;
      } finally {
        secret.fill(0);
      }
    },

    async pending(): Promise<ApprovalRequest[]> {
      pruneUncertain();
      const enrolment = await load();
      if (!enrolment) return [];
      const data = await call(enrolment, "/v1/approvals/pending");
      if (!Array.isArray(data.approvals)) {
        throw new Error("Invalid pending approvals response from z0live broker.");
      }
      const approvals: ApprovalRequest[] = [];
      for (const raw of data.approvals) {
        const parsed = parseApprovalRequest(raw);
        if (!parsed) {
          throw new Error("Invalid pending approval entry from z0live broker.");
        }
        approvals.push(parsed);
      }
      const liveIds = new Set(approvals.map((item) => item.id));
      for (const id of uncertainSubmissions.keys()) {
        if (!liveIds.has(id)) uncertainSubmissions.delete(id);
      }
      return approvals;
    },

    /** One tap: the fingerprint releases the key, the key signs the challenge, the broker verifies. */
    approve(request: ApprovalRequest, options?: ApproveOptions): Promise<ApprovalOutcome> {
      pruneUncertain();
      if (uncertainSubmissions.has(request.id)) {
        return Promise.reject(createApprovalSubmissionUncertainError());
      }
      const existing = inFlight.get(request.id);
      if (existing) return existing.settled;

      const entry: InFlightDecision = {
        phase: "authenticating",
        cancelled: false,
        cancelReason: null,
        denyPromise: null,
        settled: Promise.resolve({ status: "denied", reason: "cancelled" }),
      };

      const settled = (async (): Promise<ApprovalOutcome> => {
        const enrolment = await load();
        if (entry.cancelled) {
          if (entry.denyPromise) return await entry.denyPromise;
          return { status: "denied", reason: entry.cancelReason ?? "denied" };
        }
        if (!enrolment) throw new Error("This phone is not enrolled for approvals.");
        if (now() >= request.expires_at * 1000) return { status: "expired" };
        let stored: string | null;
        try {
          stored = await device.vault.get(enrolment.keyAlias ?? PRIVATE_KEY, {
            prompt: `Approve: ${request.title}`,
          });
        } catch {
          if (entry.cancelled) {
            if (entry.denyPromise) return await entry.denyPromise;
            return { status: "denied", reason: entry.cancelReason ?? "denied" };
          }
          // Synchronously claim submission ownership before notifying listeners or awaiting I/O.
          entry.phase = "submitting";
          options?.onPhaseChange?.("submitting");
          await submitDecision(enrolment, request, {
            decision: "deny",
            reason: "biometric_cancelled",
          });
          return { status: "denied", reason: "biometric_cancelled" };
        }
        // Synchronous cancellation check and atomic ownership transition (no await gap).
        if (entry.cancelled) {
          if (entry.denyPromise) return await entry.denyPromise;
          return { status: "denied", reason: entry.cancelReason ?? "denied" };
        }
        if (now() >= request.expires_at * 1000) return { status: "expired" };
        if (!stored) throw new Error("Approval key missing; enrol again.");
        entry.phase = "submitting";
        options?.onPhaseChange?.("submitting");
        const secret = unhex(stored);
        try {
          const signature = p256
            .sign(sha256(new TextEncoder().encode(request.challenge)), secret)
            .toCompactRawBytes();
          await submitDecision(enrolment, request, {
            decision: "approve",
            key_id: enrolment.keyId,
            signature: b64(signature),
          });
          return { status: "approved" };
        } finally {
          secret.fill(0);
        }
      })().finally(() => {
        if (inFlight.get(request.id) === entry) {
          inFlight.delete(request.id);
        }
      });

      entry.settled = settled;
      inFlight.set(request.id, entry);
      options?.onPhaseChange?.("authenticating");
      return settled;
    },

    deny(request: ApprovalRequest, reason = "denied"): Promise<ApprovalOutcome> {
      pruneUncertain();
      if (uncertainSubmissions.has(request.id)) {
        return Promise.reject(createApprovalSubmissionUncertainError());
      }
      const existing = inFlight.get(request.id);
      if (existing) {
        if (existing.phase === "submitting") {
          return existing.settled;
        }
        existing.cancelled = true;
        existing.cancelReason ??= reason;
        if (!existing.denyPromise) {
          const cancelReason = existing.cancelReason;
          existing.denyPromise = (async (): Promise<ApprovalOutcome> => {
            const enrolment = await load();
            if (!enrolment) throw new Error("This phone is not enrolled for approvals.");
            await submitDecision(enrolment, request, { decision: "deny", reason: cancelReason });
            return { status: "denied", reason: cancelReason };
          })();
        }
        return existing.denyPromise;
      }

      const entry: InFlightDecision = {
        phase: "submitting",
        cancelled: true,
        cancelReason: reason,
        denyPromise: null,
        settled: Promise.resolve({ status: "denied", reason }),
      };

      const settled = (async (): Promise<ApprovalOutcome> => {
        const enrolment = await load();
        if (!enrolment) throw new Error("This phone is not enrolled for approvals.");
        await submitDecision(enrolment, request, { decision: "deny", reason });
        return { status: "denied", reason };
      })().finally(() => {
        if (inFlight.get(request.id) === entry) {
          inFlight.delete(request.id);
        }
      });

      entry.settled = settled;
      inFlight.set(request.id, entry);
      return settled;
    },
  };
}

export type BiometricGate = ReturnType<typeof createBiometricGate>;
