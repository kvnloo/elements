/**
 * Hermes gateway (`:9119`) connection adapter. Contract (hermes_cli/dashboard_auth/routes.py,
 * web_server_boundary.py):
 * - HTTP uses `Authorization: Bearer <token>`.
 * - A WebSocket cannot set headers, so `POST /api/auth/ws-ticket` mints a 30s single-use ticket.
 *   The socket presents it as the `hermes-gateway-ticket.<ticket>` subprotocol next to
 *   `hermes-gateway-v1` (kept out of the URL so it never lands in logs). One ticket per socket.
 *
 * Domain model: a `GatewayLink` is a validated, tailnet-only origin plus a bearer credential.
 * Everything that talks to the gateway takes a `GatewayLink`, so validation happens once, here.
 */

export interface GatewayLink {
  /** `https://host.tailnet.ts.net:9119` or `http://100.x.y.z:9119`; no path, no credentials. */
  readonly origin: string;
  /** Bearer credential. Never log it. */
  readonly token: string;
}

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const TOKEN_PATTERN = /^[\x21-\x7e]{8,2048}$/;
const WS_PROTOCOL = "hermes-gateway-v1";
const WS_TICKET_PREFIX = "hermes-gateway-ticket.";

const isTailnetIp = (host: string): boolean =>
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host);
const isMagicDns = (host: string): boolean =>
  host.endsWith(".ts.net") && host.length > ".ts.net".length;
const isLoopback = (host: string): boolean => host === "127.0.0.1" || host === "localhost";

/**
 * Accepts `z0hermes://connect?url=<origin>&token=<token>` or `https://<private:tailnet-name>:9119/#token=…`.
 * A link is a bearer credential: only tailnet/loopback origins and no embedded userinfo. Plain
 * `http:` is allowed only for tailnet IPs and loopback (WireGuard already encrypts them).
 */
export function parseGatewayLink(input: string): GatewayLink | null {
  let link: URL;
  try {
    link = new URL(input.trim());
  } catch {
    return null;
  }
  let rawOrigin: string | null;
  let rawToken: string | null;
  if (link.protocol === "z0hermes:" && link.hostname === "connect") {
    rawOrigin = link.searchParams.get("url");
    rawToken = link.searchParams.get("token");
  } else if (link.protocol === "https:" || link.protocol === "http:") {
    if (link.pathname !== "/" || link.search || link.username || link.password) return null;
    rawOrigin = link.origin;
    rawToken = new URLSearchParams(link.hash.replace(/^#/, "")).get("token");
  } else {
    return null;
  }
  const token = rawToken?.trim();
  if (!rawOrigin || !token || !TOKEN_PATTERN.test(token)) return null;
  let origin: URL;
  try {
    origin = new URL(rawOrigin);
  } catch {
    return null;
  }
  if (origin.username || origin.password) return null;
  if (origin.pathname !== "/" || origin.search || origin.hash) return null;
  const host = origin.hostname;
  const allowed =
    origin.protocol === "https:"
      ? isMagicDns(host) || isTailnetIp(host) || isLoopback(host)
      : origin.protocol === "http:" && (isTailnetIp(host) || isLoopback(host));
  return allowed ? { origin: origin.origin, token } : null;
}

export type GatewayErrorKind = "unauthorized" | "http" | "malformed" | "network";

// @effect-diagnostics-next-line extendsNativeError:off - plain RN client code, not an Effect program.
export class GatewayError extends Error {
  readonly kind: GatewayErrorKind;
  readonly status: number | undefined;
  constructor(kind: GatewayErrorKind, message: string, status?: number) {
    super(message);
    this.name = "GatewayError";
    this.kind = kind;
    this.status = status;
  }
}

export interface SocketTicket {
  /** `wss://…` (or `ws://` for plain-http links) URL for the requested path; carries no secret. */
  readonly url: string;
  /** Pass as the WebSocket `protocols` argument. Contains the single-use ticket. */
  readonly protocols: ReadonlyArray<string>;
  readonly ttlSeconds: number;
}

export interface GatewayClient {
  getJson(path: string): Promise<unknown>;
  postJson(path: string, body?: unknown): Promise<unknown>;
  patchJson(path: string, body: unknown): Promise<unknown>;
  /** Mints one single-use ticket for one socket on `path` (default `/api/ws`). */
  mintSocket(path?: string): Promise<SocketTicket>;
}

export function createGatewayClient(link: GatewayLink, fetchImpl: FetchLike): GatewayClient {
  async function request(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    if (!path.startsWith("/")) throw new GatewayError("malformed", "path must start with /");
    let res;
    try {
      res = await fetchImpl(`${link.origin}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${link.token}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (cause) {
      throw new GatewayError("network", cause instanceof Error ? cause.message : "network error");
    }
    if (res.status === 401 || res.status === 403)
      throw new GatewayError("unauthorized", "gateway rejected the token", res.status);
    if (!res.ok)
      throw new GatewayError("http", `gateway ${method} ${path} -> ${res.status}`, res.status);
    try {
      return await res.json();
    } catch {
      throw new GatewayError("malformed", `gateway ${path} returned non-JSON`, res.status);
    }
  }

  return {
    getJson: (path) => request("GET", path),
    postJson: (path, body) => request("POST", path, body ?? {}),
    patchJson: (path, body) => request("PATCH", path, body),
    async mintSocket(path = "/api/ws") {
      const minted = await request("POST", "/api/auth/ws-ticket", {});
      const record = (typeof minted === "object" && minted !== null ? minted : {}) as Record<
        string,
        unknown
      >;
      const ticket = record["ticket"];
      if (typeof ticket !== "string" || ticket.length === 0)
        throw new GatewayError("malformed", "ws-ticket response has no ticket");
      const ttl = record["ttl_seconds"];
      const origin = new URL(link.origin);
      origin.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
      return {
        url: new URL(path, origin).toString(),
        protocols: [WS_PROTOCOL, `${WS_TICKET_PREFIX}${ticket}`],
        ttlSeconds: typeof ttl === "number" ? ttl : 30,
      };
    },
  };
}
