import * as SecureStore from "expo-secure-store";

export interface Z0Pairing {
  /** HTTPS origin of the z0live broker, e.g. https://host.tailnet.ts.net:8791. */
  readonly origin: string;
  /** Device bearer token. Treat as a credential; never log it. */
  readonly token: string;
}

const PAIRING_KEY = "t3code.z0live.pairing.v1";

/** The first `z0live://pair?...` link in pasted text, e.g. the whole `z0live pair` CLI output. */
const PAIR_LINK = /(?<![\w.+-])z0live:\/\/pair\?[^\s"'<>`]+/;

/**
 * Parse `z0live://pair?url=<origin>&token=<token>` (the broker's QR/deeplink), alone or inside
 * pasted `z0live pair` output. Only canonical HTTPS tailnet origins are accepted, and a bare
 * `https://...?token=` link never is: a pairing link is a bearer credential and must not be
 * redirected to an arbitrary host.
 */
export function parsePairingLink(input: string): Z0Pairing | null {
  const found = PAIR_LINK.exec(input)?.[0];
  if (!found) return null;
  let link: URL;
  try {
    link = new URL(found);
  } catch {
    return null;
  }
  if (link.protocol !== "z0live:" || link.hostname !== "pair") return null;
  const token = link.searchParams.get("token")?.trim();
  const rawOrigin = link.searchParams.get("url");
  if (!token || !/^[\x21-\x7e]{8,512}$/.test(token) || !rawOrigin) return null;
  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    return null;
  }
  const tailnet = origin.hostname.endsWith(".ts.net") && origin.hostname.length > ".ts.net".length;
  if (origin.protocol !== "https:" || !tailnet || origin.username || origin.password) return null;
  if (origin.pathname !== "/" || origin.search || origin.hash) return null;
  return { origin: origin.origin, token };
}

export async function loadPairing(): Promise<Z0Pairing | null> {
  const raw = await SecureStore.getItemAsync(PAIRING_KEY);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "object" && value !== null && "origin" in value && "token" in value) {
      const { origin, token } = value;
      if (typeof origin === "string" && typeof token === "string") return { origin, token };
    }
  } catch {
    /* A corrupt record is the same as no pairing. */
  }
  return null;
}

export async function savePairing(pairing: Z0Pairing): Promise<void> {
  await SecureStore.setItemAsync(PAIRING_KEY, JSON.stringify(pairing));
}

export async function clearPairing(): Promise<void> {
  await SecureStore.deleteItemAsync(PAIRING_KEY);
}

/** The inbox cursor is not secret, but it is scoped to the paired device so a re-pair starts fresh. */
export function cursorKey(pairing: Z0Pairing): string {
  let hash = 5381;
  for (const ch of pairing.token) hash = ((hash << 5) + hash + ch.charCodeAt(0)) | 0;
  return `t3code.z0live.inbox.${(hash >>> 0).toString(36)}`;
}
