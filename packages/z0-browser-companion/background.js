/* global chrome */
/**
 * Elements Local Sparks Companion (Manifest V3 background service worker).
 * Captures only allowlisted public pages after >=20s dwell or 1-click save,
 * strips tracking params, refuses sensitive params, and posts strictly to 127.0.0.1.
 */

const DWELL_THRESHOLD_MS = 20_000;
const DEFAULT_PORT = 3773;
const DEFAULT_ALLOWLIST = [
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "github.com",
  "arxiv.org",
  "news.ycombinator.com",
];

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "ref_src",
  "ref_url",
  "si",
]);

const SENSITIVE_PARAM_KEYS = new Set([
  "token",
  "access_token",
  "id_token",
  "refresh_token",
  "code",
  "auth",
  "key",
  "api_key",
  "apikey",
  "session",
  "session_id",
  "password",
  "secret",
  "cookie",
  "jwt",
  "sig",
  "signature",
  "credential",
]);

const SENSITIVE_URL_SUBSTRINGS = [
  "token=",
  "code=",
  "auth=",
  "key=",
  "session=",
  "password=",
  "secret=",
];

const DEFAULT_CONFIG = {
  enabled: true,
  port: DEFAULT_PORT,
  token: "",
  allowlist: DEFAULT_ALLOWLIST,
};

const dwellTimers = new Map();
const capturedInSession = new Set();

function normalizeDomain(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "");
}

function normalizePort(raw) {
  const num = Number.parseInt(String(raw ?? DEFAULT_PORT), 10);
  return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : DEFAULT_PORT;
}

function isLocalOrPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (
    host === "::1" ||
    host === "::" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  ) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

/** Validates and cleans a URL; returns null if unsafe or containing sensitive parameters. */
function sanitizePublicUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) return null;
  const lowerRaw = rawUrl.toLowerCase();
  for (const needle of SENSITIVE_URL_SUBSTRINGS) {
    if (lowerRaw.includes(needle)) return null;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (isLocalOrPrivateHost(parsed.hostname)) return null;

  for (const [paramKey] of parsed.searchParams) {
    const key = paramKey.toLowerCase();
    if (
      SENSITIVE_PARAM_KEYS.has(key) ||
      key.includes("token") ||
      key.includes("secret") ||
      key.includes("password") ||
      key.includes("session") ||
      key.includes("auth")
    ) {
      return null;
    }
  }

  if (parsed.hash) {
    const hashLower = parsed.hash.toLowerCase();
    for (const needle of SENSITIVE_URL_SUBSTRINGS) {
      if (hashLower.includes(needle)) return null;
    }
  }

  for (const key of Array.from(parsed.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.toString();
}

function matchesAllowlist(urlString, allowlist) {
  let host;
  try {
    host = new URL(urlString).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return allowlist.some((entry) => {
    const domain = normalizeDomain(entry);
    return domain.length > 0 && (host === domain || host.endsWith(`.${domain}`));
  });
}

function classifyUrl(urlString) {
  const host = new URL(urlString).hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    return { source: "youtube", mediaKind: "video" };
  }
  if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
    return { source: "x", mediaKind: "post" };
  }
  if (host === "github.com" || host === "gist.github.com") {
    return { source: "github", mediaKind: "repo" };
  }
  return { source: "browser", mediaKind: "bookmark" };
}

async function loadConfig() {
  const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
  const allowlist = Array.isArray(stored.allowlist)
    ? stored.allowlist.map(normalizeDomain).filter(Boolean)
    : DEFAULT_ALLOWLIST;
  return {
    enabled: Boolean(stored.enabled),
    port: normalizePort(stored.port),
    token: typeof stored.token === "string" ? stored.token.trim() : "",
    allowlist,
  };
}

async function postSparkToLocalhost(tab, config, options = { bypassAllowlist: false }) {
  if (!config.token) {
    return { ok: false, error: "Companion token is not configured." };
  }
  const cleanUrl = sanitizePublicUrl(tab.url);
  if (!cleanUrl) {
    return { ok: false, error: "Skipped private, non-http, or sensitive-parameter URL." };
  }
  if (!options.bypassAllowlist && !matchesAllowlist(cleanUrl, config.allowlist)) {
    return { ok: false, error: "Domain is not in your allowlist." };
  }

  const { source, mediaKind } = classifyUrl(cleanUrl);
  const title = (tab.title || new URL(cleanUrl).hostname).trim().slice(0, 140);
  const endpoint = `http://127.0.0.1:${normalizePort(config.port)}/api/local/sparks/capture`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-elements-companion-token": config.token,
      },
      body: JSON.stringify({
        source,
        mediaKind,
        title,
        url: cleanUrl,
        tags: ["browser-companion"],
      }),
    });
  } catch (error) {
    return {
      ok: false,
      error: `Could not reach ${endpoint}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!response.ok) {
    return { ok: false, error: `Local Elements server responded ${response.status}.` };
  }

  capturedInSession.add(cleanUrl);
  const data = await response.json().catch(() => ({}));
  return { ok: true, deduplicated: Boolean(data.deduplicated), url: cleanUrl };
}

function clearDwellTimer(tabId) {
  const existing = dwellTimers.get(tabId);
  if (existing !== undefined) {
    clearTimeout(existing);
    dwellTimers.delete(tabId);
  }
}

async function scheduleDwellCapture(tabId) {
  clearDwellTimer(tabId);
  const config = await loadConfig();
  if (!config.enabled || !config.token) return;

  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  if (!tab || !tab.active || !tab.url) return;

  const cleanUrl = sanitizePublicUrl(tab.url);
  if (!cleanUrl || capturedInSession.has(cleanUrl)) return;
  if (!matchesAllowlist(cleanUrl, config.allowlist)) return;

  const timerId = setTimeout(async () => {
    dwellTimers.delete(tabId);
    try {
      const latestConfig = await loadConfig();
      if (!latestConfig.enabled || !latestConfig.token) return;
      const currentTab = await chrome.tabs.get(tabId);
      if (!currentTab || !currentTab.active) return;
      const currentClean = sanitizePublicUrl(currentTab.url);
      if (currentClean !== cleanUrl || capturedInSession.has(cleanUrl)) return;
      await postSparkToLocalhost(currentTab, latestConfig, { bypassAllowlist: false });
    } catch {
      // Tab closed or server offline; ignore silently.
    }
  }, DWELL_THRESHOLD_MS);

  dwellTimers.set(tabId, timerId);
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void scheduleDwellCapture(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "complete") {
    if (tab.active) {
      void scheduleDwellCapture(tabId);
    } else {
      clearDwellTimer(tabId);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearDwellTimer(tabId);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "getState") {
    void loadConfig().then((config) => sendResponse({ ok: true, config }));
    return true;
  }

  if (message.type === "saveConfig") {
    const next = {
      enabled: Boolean(message.config?.enabled),
      port: normalizePort(message.config?.port),
      token: typeof message.config?.token === "string" ? message.config.token.trim() : "",
      allowlist: Array.isArray(message.config?.allowlist)
        ? [...new Set(message.config.allowlist.map(normalizeDomain).filter(Boolean))]
        : DEFAULT_ALLOWLIST,
    };
    void chrome.storage.local.set(next).then(() => sendResponse({ ok: true, config: next }));
    return true;
  }

  if (message.type === "saveCurrentTab") {
    void (async () => {
      const config = await loadConfig();
      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab) {
        sendResponse({ ok: false, error: "No active browser tab found." });
        return;
      }
      const result = await postSparkToLocalhost(activeTab, config, { bypassAllowlist: true });
      sendResponse(result);
    })();
    return true;
  }

  return false;
});
