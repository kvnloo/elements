import * as SecureStore from "expo-secure-store";

export type RippleBoard = "hq" | "taku" | "room";

export interface ParsedRippleUrl {
  readonly origin: string;
  readonly pathname: string;
  /** Preserved fragment (`#t=...`), treated as a credential and never logged. */
  readonly tokenHash: string;
}

const RIPPLE_URL_KEY = "t3code.z0.ripple.url.v1";

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/**
 * Parse a Ripple URL (`https://...#t=<token>` or loopback `http://127.0.0.1:...`).
 * Rejects insecure non-loopback HTTP, embedded credentials, and non-HTTP schemes.
 */
export function parseRippleDeskUrl(input: string): ParsedRippleUrl | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const candidate = /https?:\/\/[^\s<>"]+/.exec(trimmed)?.[0]?.replace(/[.,)>]+$/, "") ?? trimmed;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!url.hostname || url.username || url.password) return null;
  const secure = url.protocol === "https:";
  const loopbackHttp = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (!secure && !loopbackHttp) return null;
  if (url.hash && /[\s\x00-\x1f]/.test(url.hash)) return null;
  return {
    origin: url.origin,
    pathname: url.pathname || "/",
    tokenHash: url.hash,
  };
}

export function buildRippleBoardUrl(parsed: ParsedRippleUrl, board: RippleBoard): string {
  const query =
    board === "hq"
      ? "?mode=desk&board=hq"
      : board === "taku"
        ? "?mode=desk&board=taku"
        : "?mode=canvas";
  return `${parsed.origin}${parsed.pathname}${query}${parsed.tokenHash}`;
}

export function displayRippleOrigin(parsed: ParsedRippleUrl): string {
  return parsed.origin;
}

export async function loadRippleUrl(): Promise<ParsedRippleUrl | null> {
  const raw = await SecureStore.getItemAsync(RIPPLE_URL_KEY);
  return raw ? parseRippleDeskUrl(raw) : null;
}

export async function saveRippleUrl(raw: string): Promise<ParsedRippleUrl | null> {
  const parsed = parseRippleDeskUrl(raw);
  if (!parsed) return null;
  await SecureStore.setItemAsync(
    RIPPLE_URL_KEY,
    `${parsed.origin}${parsed.pathname}${parsed.tokenHash}`,
  );
  return parsed;
}

export async function clearRippleUrl(): Promise<void> {
  await SecureStore.deleteItemAsync(RIPPLE_URL_KEY);
}
