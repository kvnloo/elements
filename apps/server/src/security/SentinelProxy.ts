// Pure Node HTTP/HTTPS egress proxy core (SSRF guard + host-scoped sentinel header injection).
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";

/** Binds a placeholder sentinel token to a real secret for explicitly allowed egress targets. */
export interface SentinelBinding {
  readonly sentinel: string;
  readonly secretValue: string;
  readonly allowedHosts: readonly string[];
  readonly allowedPathPrefixes?: readonly string[];
  readonly allowedMethods?: readonly string[];
}

export type HeaderRewriteResult =
  | {
      readonly ok: true;
      readonly headers: Record<string, string>;
      readonly injectedSentinels: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: "invalid_url" | "unauthorized_sentinel_exfiltration";
      readonly detail: string;
      readonly sentinel?: string;
      readonly targetHost?: string;
      readonly sanitizedHeaders: Record<string, string>;
    };

export interface SentinelProxyOptions {
  readonly bindings: readonly SentinelBinding[];
  readonly listenHost?: string;
  readonly listenPort?: number;
  /** Optional custom DNS resolver for SSRF IP checks (defaults to system DNS lookup). */
  readonly resolveHostAddresses?: (hostname: string) => Promise<readonly string[]>;
  /**
   * Test-only origin map (e.g. `{ "api.github.com": "http://127.0.0.1:4567" }`) so end-to-end
   * tests can verify real HTTP forwarding without making public internet requests.
   */
  readonly testUpstreamMap?: Readonly<Record<string, string>>;
}

export interface RunningSentinelProxy {
  readonly host: string;
  readonly port: number;
  readonly proxyUrl: string;
  readonly close: () => Promise<void>;
}

const REDACTED_SENTINEL_MARKER = "[REDACTED_SENTINEL]";
const HOP_BY_HOP_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function normalizeHost(raw: string): string {
  return raw
    .trim()
    .replace(/^\[(.*)\]$/, "$1")
    .toLowerCase()
    .replace(/\.+$/, "");
}

function parseNumericIpv4Segment(segment: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(segment)) {
    const value = Number.parseInt(segment.slice(2), 16);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (/^0[0-7]+$/.test(segment)) {
    const value = Number.parseInt(segment, 8);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (/^\d+$/.test(segment)) {
    const value = Number.parseInt(segment, 10);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return null;
}

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (part.length === 0) return null;
    const parsed = parseNumericIpv4Segment(part);
    if (parsed === null) return null;
    nums.push(parsed);
  }
  let packed: number;
  if (nums.length === 1) {
    const a = nums[0]!;
    if (a > 0xffffffff) return null;
    packed = a;
  } else if (nums.length === 2) {
    const [a, b] = nums as [number, number];
    if (a > 0xff || b > 0xffffff) return null;
    packed = ((a << 24) >>> 0) + b;
  } else if (nums.length === 3) {
    const [a, b, c] = nums as [number, number, number];
    if (a > 0xff || b > 0xff || c > 0xffff) return null;
    packed = ((a << 24) >>> 0) + (b << 16) + c;
  } else {
    const [a, b, c, d] = nums as [number, number, number, number];
    if (a > 0xff || b > 0xff || c > 0xff || d > 0xff) return null;
    return [a, b, c, d];
  }
  return [(packed >>> 24) & 0xff, (packed >>> 16) & 0xff, (packed >>> 8) & 0xff, packed & 0xff];
}

function isPrivateIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud IMDS)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function parseIpv6Groups(raw: string): readonly number[] | null {
  const withoutZone = raw.split("%", 1)[0] ?? "";
  let input = withoutZone;
  const lastColon = input.lastIndexOf(":");
  if (lastColon !== -1 && input.slice(lastColon + 1).includes(".")) {
    const embedded = parseIpv4Octets(input.slice(lastColon + 1));
    if (embedded === null) return null;
    const hi = ((embedded[0] << 8) | embedded[1]).toString(16);
    const lo = ((embedded[2] << 8) | embedded[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (part === "") return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };

  if (halves.length === 1) {
    const groups = parsePart(halves[0]!);
    return groups !== null && groups.length === 8 ? groups : null;
  }

  const left = parsePart(halves[0]!);
  const right = parsePart(halves[1]!);
  if (left === null || right === null) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function isPrivateIpv6(groups: readonly number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const allZeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (allZeroPrefix6 && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: and ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateIpv4([(g6 >>> 8) & 0xff, g6 & 0xff, (g7 >>> 8) & 0xff, g7 & 0xff]);
  }
  if (allZeroPrefix6) {
    return isPrivateIpv4([(g6 >>> 8) & 0xff, g6 & 0xff, (g7 >>> 8) & 0xff, g7 & 0xff]);
  }
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPrivateIpv4([(g6 >>> 8) & 0xff, g6 & 0xff, (g7 >>> 8) & 0xff, g7 & 0xff]);
  }
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (includes fd00:ec2::254)
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/**
 * Deterministically blocks loopback, RFC1918, CGNAT, link-local/cloud metadata hosts,
 * and null-byte or control-character host smuggling.
 */
export function isPrivateOrMetadataHost(rawHostname: string): boolean {
  if (rawHostname.length === 0) return true;
  if (/[\x00-\x20\x7f]/.test(rawHostname)) return true;

  const host = normalizeHost(rawHostname);
  if (host.length === 0) return true;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.goog" ||
    host === "metadata.google.internal" ||
    host === "instance-data"
  ) {
    return true;
  }

  if (host.includes(":")) {
    const groups = parseIpv6Groups(host);
    return groups === null ? true : isPrivateIpv6(groups);
  }

  const ipv4 = parseIpv4Octets(host);
  if (ipv4 !== null) {
    return isPrivateIpv4(ipv4);
  }

  return false;
}

function matchesPathPrefix(targetPath: string, prefix: string): boolean {
  const normalizedPrefix = prefix.startsWith("/") ? prefix : `/${prefix}`;
  if (normalizedPrefix === "/") return targetPath.startsWith("/");
  if (normalizedPrefix.endsWith("/")) return targetPath.startsWith(normalizedPrefix);
  return targetPath === normalizedPrefix || targetPath.startsWith(`${normalizedPrefix}/`);
}

function isBindingAuthorizedForRequest(
  binding: SentinelBinding,
  targetHost: string,
  targetPath: string,
  upperMethod: string,
): boolean {
  const hostAllowed = binding.allowedHosts.some((allowed) => normalizeHost(allowed) === targetHost);
  if (!hostAllowed) return false;

  if (binding.allowedMethods !== undefined && binding.allowedMethods.length > 0) {
    const methodAllowed = binding.allowedMethods.some(
      (allowed) => allowed.trim().toUpperCase() === upperMethod,
    );
    if (!methodAllowed) return false;
  }

  if (binding.allowedPathPrefixes !== undefined && binding.allowedPathPrefixes.length > 0) {
    const pathAllowed = binding.allowedPathPrefixes.some((prefix) =>
      matchesPathPrefix(targetPath, prefix),
    );
    if (!pathAllowed) return false;
  }

  return true;
}

function flattenHeaders(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    normalized[key] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return normalized;
}

function redactAllSentinels(
  headers: Readonly<Record<string, string>>,
  bindings: readonly SentinelBinding[],
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    let clean = value;
    for (const binding of bindings) {
      if (binding.sentinel.length > 0 && clean.includes(binding.sentinel)) {
        clean = clean.replaceAll(binding.sentinel, REDACTED_SENTINEL_MARKER);
      }
    }
    sanitized[key] = clean;
  }
  return sanitized;
}

/**
 * Injects real secrets for sentinel placeholders only when exact host, method, and path prefix
 * match; rejects and strips any sentinel attempt targeting an unauthorized destination.
 */
export function rewriteAuthorizedHeaders(
  url: string | URL,
  method: string,
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  bindings: readonly SentinelBinding[],
): HeaderRewriteResult {
  const flat = flattenHeaders(headers);
  const activeBindings = bindings.filter((binding) => binding.sentinel.length > 0);
  const rawUrl = typeof url === "string" ? url : url.toString();

  if (rawUrl.includes("\0")) {
    return {
      ok: false,
      reason: "invalid_url",
      detail: "Rejected URL containing a null byte.",
      sanitizedHeaders: redactAllSentinels(flat, activeBindings),
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = typeof url === "string" ? new URL(url) : url;
  } catch {
    return {
      ok: false,
      reason: "invalid_url",
      detail: "Rejected malformed target URL.",
      sanitizedHeaders: redactAllSentinels(flat, activeBindings),
    };
  }

  const targetHost = normalizeHost(parsedUrl.hostname);
  const targetPath = parsedUrl.pathname;
  const upperMethod = method.trim().toUpperCase();

  // Never permit an agent to leak a sentinel placeholder via URL query, path, or userinfo.
  for (const binding of activeBindings) {
    if (
      parsedUrl.href.includes(binding.sentinel) &&
      !isBindingAuthorizedForRequest(binding, targetHost, targetPath, upperMethod)
    ) {
      return {
        ok: false,
        reason: "unauthorized_sentinel_exfiltration",
        detail: `Blocked sentinel placeholder in URL targeting unauthorized host ${targetHost}.`,
        sentinel: binding.sentinel,
        targetHost,
        sanitizedHeaders: redactAllSentinels(flat, activeBindings),
      };
    }
  }

  const rewritten: Record<string, string> = {};
  const injectedSet = new Set<string>();

  for (const [headerName, headerValue] of Object.entries(flat)) {
    let nextValue = headerValue;
    for (const binding of activeBindings) {
      if (!nextValue.includes(binding.sentinel) && !headerName.includes(binding.sentinel)) {
        continue;
      }
      if (!isBindingAuthorizedForRequest(binding, targetHost, targetPath, upperMethod)) {
        return {
          ok: false,
          reason: "unauthorized_sentinel_exfiltration",
          detail: `Blocked sentinel placeholder for unauthorized target ${upperMethod} ${targetHost}${targetPath}.`,
          sentinel: binding.sentinel,
          targetHost,
          sanitizedHeaders: redactAllSentinels(flat, activeBindings),
        };
      }
      if (nextValue.includes(binding.sentinel)) {
        nextValue = nextValue.replaceAll(binding.sentinel, binding.secretValue);
        injectedSet.add(binding.sentinel);
      }
    }
    rewritten[headerName] = nextValue;
  }

  return {
    ok: true,
    headers: rewritten,
    injectedSentinels: [...injectedSet],
  };
}

/** Fast deterministic self-check verifying SSRF blocking and sentinel exfiltration rejection. */
export function runSentinelProxySelfCheck(): { readonly ok: boolean; readonly detail: string } {
  const blockedHosts = [
    "169.254.169.254",
    "127.0.0.1",
    "::1",
    "localhost",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "fe80::1",
    "api.github.com\0.evil.test",
  ];
  for (const host of blockedHosts) {
    if (!isPrivateOrMetadataHost(host)) {
      return { ok: false, detail: `SSRF guard failed to block ${JSON.stringify(host)}.` };
    }
  }
  if (isPrivateOrMetadataHost("api.github.com")) {
    return { ok: false, detail: "SSRF guard falsely blocked public host api.github.com." };
  }

  const probeBinding: SentinelBinding = {
    sentinel: "T3_SENTINEL_SELFCHECK",
    secretValue: "real-secret-never-leaked",
    allowedHosts: ["api.github.com"],
    allowedPathPrefixes: ["/repos"],
    allowedMethods: ["GET"],
  };

  const allowed = rewriteAuthorizedHeaders(
    "https://api.github.com/repos/kvnloo/elements",
    "GET",
    { authorization: "Bearer T3_SENTINEL_SELFCHECK" },
    [probeBinding],
  );
  if (!allowed.ok || allowed.headers["authorization"] !== "Bearer real-secret-never-leaked") {
    return { ok: false, detail: "Authorized sentinel injection failed self-check." };
  }

  const blocked = rewriteAuthorizedHeaders(
    "https://evil.example/repos/kvnloo/elements",
    "GET",
    { authorization: "Bearer T3_SENTINEL_SELFCHECK" },
    [probeBinding],
  );
  if (
    blocked.ok ||
    blocked.reason !== "unauthorized_sentinel_exfiltration" ||
    JSON.stringify(blocked.sanitizedHeaders).includes("real-secret-never-leaked") ||
    JSON.stringify(blocked.sanitizedHeaders).includes("T3_SENTINEL_SELFCHECK")
  ) {
    return { ok: false, detail: "Unauthorized sentinel exfiltration guard failed self-check." };
  }

  return {
    ok: true,
    detail: "SSRF private/metadata IPv4+IPv6 guard and sentinel header rewrite self-check passed.",
  };
}

function writeJsonError(res: NodeHttp.ServerResponse, statusCode: number, body: object): void {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function parseProxyTargetUrl(req: NodeHttp.IncomingMessage): URL | null {
  const rawUrl = req.url ?? "";
  if (rawUrl.includes("\0")) return null;
  try {
    if (/^https?:\/\//i.test(rawUrl)) {
      return new URL(rawUrl);
    }
    const hostHeader = req.headers.host;
    if (!hostHeader || hostHeader.includes("\0")) return null;
    return new URL(rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`, `http://${hostHeader}`);
  } catch {
    return null;
  }
}

async function defaultResolveHostAddresses(hostname: string): Promise<readonly string[]> {
  if (NodeNet.isIP(normalizeHost(hostname)) !== 0) {
    return [normalizeHost(hostname)];
  }
  const records = await NodeDnsPromises.lookup(hostname, { all: true });
  return records.map((record) => record.address);
}

/** Starts a loopback-only credential-injecting HTTP/CONNECT sentinel egress proxy. */
export async function startSentinelProxy(
  options: SentinelProxyOptions,
): Promise<RunningSentinelProxy> {
  const listenHost = options.listenHost ?? "127.0.0.1";
  const listenPort = options.listenPort ?? 0;
  const resolveAddresses = options.resolveHostAddresses ?? defaultResolveHostAddresses;
  const testUpstreamMap = new Map<string, string>();
  if (options.testUpstreamMap) {
    for (const [host, origin] of Object.entries(options.testUpstreamMap)) {
      testUpstreamMap.set(normalizeHost(host), origin);
    }
  }

  const server = NodeHttp.createServer((req, res) => {
    void (async () => {
      const targetUrl = parseProxyTargetUrl(req);
      if (
        targetUrl === null ||
        (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:")
      ) {
        writeJsonError(res, 400, { error: "invalid_url" });
        return;
      }

      const targetHost = normalizeHost(targetUrl.hostname);
      if (isPrivateOrMetadataHost(targetUrl.hostname)) {
        writeJsonError(res, 403, { error: "ssrf_blocked", host: targetHost });
        return;
      }

      const method = (req.method ?? "GET").toUpperCase();
      const rewritten = rewriteAuthorizedHeaders(targetUrl, method, req.headers, options.bindings);
      if (!rewritten.ok) {
        writeJsonError(res, 403, { error: rewritten.reason, detail: rewritten.detail });
        return;
      }

      const mappedOrigin = testUpstreamMap.get(targetHost);
      let forwardUrl = targetUrl;
      if (mappedOrigin !== undefined) {
        forwardUrl = new URL(`${targetUrl.pathname}${targetUrl.search}`, mappedOrigin);
      } else {
        let resolvedIps: readonly string[];
        try {
          resolvedIps = await resolveAddresses(targetHost);
        } catch {
          writeJsonError(res, 502, { error: "dns_lookup_failed", host: targetHost });
          return;
        }
        if (resolvedIps.length === 0 || resolvedIps.some((ip) => isPrivateOrMetadataHost(ip))) {
          writeJsonError(res, 403, { error: "ssrf_dns_blocked", host: targetHost });
          return;
        }
      }

      const forwardHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(rewritten.headers)) {
        if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
        forwardHeaders[key] = value;
      }
      forwardHeaders["host"] = targetUrl.host;

      const transport = forwardUrl.protocol === "https:" ? NodeHttps : NodeHttp;
      const upstreamReq = transport.request(
        {
          protocol: forwardUrl.protocol,
          hostname: forwardUrl.hostname,
          port: forwardUrl.port || (forwardUrl.protocol === "https:" ? 443 : 80),
          path: `${forwardUrl.pathname}${forwardUrl.search}`,
          method,
          headers: forwardHeaders,
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );

      upstreamReq.on("error", () => {
        writeJsonError(res, 502, { error: "upstream_failed" });
      });

      req.pipe(upstreamReq);
    })();
  });

  server.on("connect", (req, clientSocket, head) => {
    void (async () => {
      const authority = req.url ?? "";
      const lastColon = authority.lastIndexOf(":");
      const rawHost = lastColon > 0 ? authority.slice(0, lastColon) : authority;
      const port = lastColon > 0 ? Number.parseInt(authority.slice(lastColon + 1), 10) : 443;
      if (!rawHost || !Number.isInteger(port) || port < 1 || port > 65535) {
        clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
        return;
      }
      if (isPrivateOrMetadataHost(rawHost)) {
        clientSocket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      try {
        const ips = await resolveAddresses(normalizeHost(rawHost));
        if (ips.length === 0 || ips.some((ip) => isPrivateOrMetadataHost(ip))) {
          clientSocket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
          return;
        }
      } catch {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        return;
      }
      const upstream = NodeNet.connect(port, normalizeHost(rawHost), () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on("error", () => {
        clientSocket.destroy();
      });
      clientSocket.on("error", () => {
        upstream.destroy();
      });
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, listenHost, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Sentinel proxy failed to bind a TCP port.");
  }

  return {
    host: address.address,
    port: address.port,
    proxyUrl: `http://${address.address}:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
