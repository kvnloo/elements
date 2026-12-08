import * as SecureStore from "expo-secure-store";

import { createVoicePeer } from "./voice-peer";
import { object, VoiceAccessDenied, type VoiceIO } from "./continuous-voice";
import { cursorKey, type Z0Pairing } from "./pairing";
import { parseBrokerLaneStatus, type Z0LiveLanes } from "./z0live-lanes";

export const PROVIDER_CALLS_URL = "https://api.openai.com/v1/realtime/calls";
export const PROVIDER_ANSWER = "provider:answer";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Broker + provider transport for one pairing. Separate from the t3code server transport. */
export function createBrokerIO(
  pairing: Z0Pairing,
  sinks: Pick<VoiceIO, "changed" | "caption" | "captureReleased">,
  fetcher: Fetch = fetch,
): VoiceIO {
  const key = cursorKey(pairing);
  const request = async (path: string, body?: unknown): Promise<unknown> => {
    if (path === PROVIDER_ANSWER) {
      if (!object(body) || typeof body.sdp !== "string" || typeof body.secret !== "string")
        throw VoiceAccessDenied.of("WebRTC signaling failed.");
      let response: Response;
      try {
        response = await fetcher(PROVIDER_CALLS_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${body.secret}`, "content-type": "application/sdp" },
          body: body.sdp,
          signal: AbortSignal.timeout(20_000),
          redirect: "error",
        });
      } catch {
        throw VoiceAccessDenied.of("WebRTC signaling failed.");
      }
      if (response.status === 401 || response.status === 403)
        throw VoiceAccessDenied.of("Voice session was rejected. Pair z0live again.");
      if (!response.ok) throw VoiceAccessDenied.of("WebRTC signaling failed.");
      const sdp = await response.text().catch(() => "");
      if (!sdp.startsWith("v=0")) throw VoiceAccessDenied.of("WebRTC signaling failed.");
      return sdp;
    }
    if (!path.startsWith("/v1/")) throw new Error("Voice broker not trusted");
    const response = await fetcher(`${pairing.origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403)
      throw VoiceAccessDenied.of("z0live rejected this device. Pair again.");
    if (!response.ok) {
      const detail = await response
        .json()
        .then((data) =>
          object(data) && typeof data.error === "string" && data.error.trim().length > 0
            ? data.error.trim()
            : null,
        )
        .catch(() => null);
      if (
        detail &&
        (response.status === 400 || response.status === 404 || response.status === 422)
      ) {
        throw VoiceAccessDenied.of(detail);
      }
      throw new Error(
        detail
          ? `${detail} (${response.status})`
          : `Voice broker request refused (${response.status})`,
      );
    }
    return response.json();
  };
  return {
    request,
    peer: (event, ready, lost) => createVoicePeer(event, ready, lost),
    cursor: {
      read: async () => {
        const raw = await SecureStore.getItemAsync(key);
        return raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
      },
      write: (value) => SecureStore.setItemAsync(key, String(value)),
    },
    ...sinks,
  };
}

export type BrokerCheck = { ok: true } | { ok: false; reason: string };

/** `GET /v1/health` with the pairing's bearer: proves the origin is reachable and the token is accepted. */
export async function checkBroker(
  pairing: Z0Pairing,
  fetcher: Fetch = fetch,
): Promise<BrokerCheck> {
  let response: Response;
  try {
    response = await fetcher(`${pairing.origin}/v1/health`, {
      method: "GET",
      headers: { authorization: `Bearer ${pairing.token}` },
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
  } catch {
    return { ok: false, reason: "Can't reach z0live. Is Tailscale on and the desktop awake?" };
  }
  if (response.status === 401 || response.status === 403)
    return { ok: false, reason: "z0live rejected this link. Run `z0live pair t3code` again." };
  const body: unknown = await response.json().catch(() => null);
  return response.ok && object(body) && body.ok === true
    ? { ok: true }
    : { ok: false, reason: `z0live answered but is not healthy (${response.status}).` };
}

/** Polls the broker's read-only lane telemetry for the active session; never throws to callers. */
export async function fetchBrokerLanes(
  pairing: Z0Pairing,
  sessionId: string,
  signal?: AbortSignal,
  fetcher: Fetch = fetch,
): Promise<Z0LiveLanes | null> {
  if (!sessionId) return null;
  try {
    const response = await fetcher(
      `${pairing.origin}/v1/lanes/status?session_id=${encodeURIComponent(sessionId)}`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${pairing.token}` },
        signal: signal ?? AbortSignal.timeout(3_000),
        redirect: "error",
      },
    );
    if (!response.ok) return null;
    return parseBrokerLaneStatus(await response.json());
  } catch {
    return null;
  }
}
