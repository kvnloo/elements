import type {
  CollaboratorProfile,
  DraftDmInput,
  SocialAccountLink,
  SocialProvider,
  WavelengthOwedThread,
  WavelengthFeed,
  WavelengthPlaybook,
  WavelengthReciprocity,
  WavelengthWarmPath,
} from "@t3tools/contracts";

import { isWavelengthStop } from "@t3tools/contracts";
import { safeHttpsUrl } from "./dmDrafting.ts";

/**
 * Optional bridge to a local Wavelength service (HTTP v1). It is zero-config safe: with nothing
 * listening it costs one 1s probe, then stays quiet for 30s so cards open without delay.
 */
export const WAVELENGTH_DEFAULT_URL = "http://127.0.0.1:7742";
const WAVELENGTH_TIMEOUT_MS = 1_000;
const WAVELENGTH_BACKOFF_MS = 30_000;

export interface WavelengthEnrichment {
  readonly socialAccounts: ReadonlyArray<SocialAccountLink>;
  readonly rippleUrl?: string;
  readonly hermesMeetingsUrl?: string;
  readonly reciprocity?: WavelengthReciprocity;
  readonly warmPaths?: ReadonlyArray<WavelengthWarmPath>;
  readonly activeRepos?: ReadonlyArray<string>;
  readonly owedThreads?: ReadonlyArray<WavelengthOwedThread>;
}

export interface WavelengthDraft {
  readonly platform: SocialProvider;
  readonly recipient: string;
  readonly draft: string;
  readonly deepLink: string | null;
  readonly beeperUri: string | null;
  readonly reciprocityWarning: string | null;
}

type DraftResponse = WavelengthDraft | { readonly stopped: string } | null;

export interface WavelengthClient {
  readonly feed: () => Promise<WavelengthFeed>;
  readonly playbook: (repo: string) => Promise<WavelengthPlaybook | null>;
  /** Null when Wavelength is down, does not know the login, or answers something unreadable. */
  readonly who: (login: string) => Promise<WavelengthEnrichment | null>;
  readonly draftDm: (input: DraftDmInput) => Promise<DraftResponse>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const PROVIDER_ALIASES: Readonly<Record<string, SocialProvider>> = {
  github: "github",
  x: "x",
  twitter: "x",
  linkedin: "linkedin",
  youtube: "youtube",
  bluesky: "bluesky",
  mastodon: "mastodon",
  discord: "discord",
  twitch: "twitch",
  instagram: "instagram",
  facebook: "facebook",
  reddit: "reddit",
  website: "website",
  web: "website",
  email: "email",
};

const toProvider = (value: unknown): SocialProvider =>
  PROVIDER_ALIASES[text(value)?.toLowerCase() ?? ""] ?? "generic";

const fallbackIdentityUrl = (
  provider: SocialProvider,
  handle: string | undefined,
): string | null => {
  if (handle === undefined) return null;
  const clean = handle.replace(/^@+/u, "");
  if (clean === "") return null;
  switch (provider) {
    case "github":
      return `https://github.com/${encodeURIComponent(clean)}`;
    case "x":
      return `https://x.com/${encodeURIComponent(clean)}`;
    case "bluesky":
      return `https://bsky.app/profile/${encodeURIComponent(clean)}`;
    case "linkedin":
      return `https://www.linkedin.com/in/${encodeURIComponent(clean)}`;
    case "youtube":
      return `https://www.youtube.com/@${encodeURIComponent(clean)}`;
    case "reddit":
      return `https://www.reddit.com/user/${encodeURIComponent(clean)}`;
    case "twitch":
      return `https://www.twitch.tv/${encodeURIComponent(clean)}`;
    case "instagram":
      return `https://www.instagram.com/${encodeURIComponent(clean)}`;
    default:
      return null;
  }
};

const toIdentity = (value: unknown): SocialAccountLink | null => {
  if (!isRecord(value)) return null;
  const provider = toProvider(value["platform"] ?? value["provider"]);
  const handle = text(value["handle"]);
  const rawUrl = text(value["url"]);
  const url =
    provider === "email"
      ? (rawUrl ?? (handle ? `mailto:${handle}` : undefined))
      : rawUrl !== undefined
        ? safeHttpsUrl(rawUrl)
        : fallbackIdentityUrl(provider, handle);
  if (url === undefined || url === null) return null;
  if (provider === "email" && !url.startsWith("mailto:")) return null;
  const proof = text(value["proof"]);
  return {
    provider,
    displayName:
      text(value["display_name"]) ??
      handle ??
      new URL(url.replace(/^mailto:/u, "https://")).hostname,
    url,
    ...(handle === undefined ? {} : { handle: handle.replace(/^@+/u, "") }),
    source: "wavelength",
    ...(proof === undefined ? {} : { proof }),
  };
};

const toReciprocity = (value: unknown): WavelengthReciprocity | undefined => {
  const direct = text(value);
  if (direct !== undefined) return { state: direct.toUpperCase() };
  if (!isRecord(value)) return undefined;
  const state = text(value["state"] ?? value["status"]);
  if (state === undefined) return undefined;
  const detail = text(value["detail"] ?? value["reason"]);
  return { state: state.toUpperCase(), ...(detail === undefined ? {} : { detail }) };
};

function stopState(body: Record<string, unknown>) {
  if (body["hard_stop"] === true) return "HARD_STOP";
  if (body["project_paused"] === true) return "PROJECT_PAUSED";
  const status = text(body["status"] ?? body["state"])?.toUpperCase();
  if (isWavelengthStop(status)) return status;
  const state = toReciprocity(body["reciprocity"])?.state;
  return isWavelengthStop(state) ? state : undefined;
}

const toWarmPath = (value: unknown): WavelengthWarmPath | null => {
  if (!isRecord(value)) return null;
  const path = Array.isArray(value["path"]) ? value["path"] : undefined;
  const hops = typeof value["hops"] === "number" ? value["hops"] : path?.length;
  if (typeof hops !== "number" || !Number.isFinite(hops) || hops < 1) return null;
  const rawVia = value["via"];
  const viaList = Array.isArray(rawVia)
    ? rawVia.map(text).filter((entry): entry is string => entry !== undefined)
    : [];
  const via =
    (viaList.length > 0 ? viaList.join(" -> ") : undefined) ??
    text(rawVia ?? value["via_name"]) ??
    (path === undefined ? undefined : text(path[Math.max(0, path.length - 2)]));
  const summary = text(value["summary"]);
  const evidenceUrls = mapList(value["evidence_urls"], (url) => safeHttpsUrl(text(url)));
  return {
    hops: Math.round(hops),
    ...(evidenceUrls.length ? { evidenceUrls } : {}),
    via: via ?? null,
    ...(summary === undefined ? {} : { summary }),
  };
};

const toRepoName = (value: unknown): string | null =>
  text(value) ??
  (isRecord(value) ? (text(value["full_name"] ?? value["repo"] ?? value["name"]) ?? null) : null);

const toOwedThread = (value: unknown): WavelengthOwedThread | null => {
  const direct = text(value);
  if (direct !== undefined) return { summary: direct };
  if (!isRecord(value)) return null;
  const repo = text(value["repo"]);
  const who = text(value["who"]);
  const fallbackSummary =
    repo !== undefined ? (who !== undefined ? `${repo} (${who})` : repo) : who;
  const summary = text(value["summary"] ?? value["title"]) ?? fallbackSummary;
  if (summary === undefined) return null;
  const url = safeHttpsUrl(text(value["url"] ?? value["thread_url"]));
  return { summary, ...(url === null ? {} : { url }) };
};

const mapList = <T>(value: unknown, map: (item: unknown) => T | null): T[] =>
  Array.isArray(value) ? value.flatMap((item) => map(item) ?? []) : [];

/** Maps `GET /api/v1/who/{login}` into card enrichment. Null when Wavelength has no match. */
export const mapWavelengthWho = (body: unknown): WavelengthEnrichment | null => {
  if (!isRecord(body)) return null;
  const stop = stopState(body);
  if (body["found"] !== true) {
    return stop ? { socialAccounts: [], reciprocity: { state: stop } } : null;
  }
  const reported = toReciprocity(body["reciprocity"]);
  const reciprocity = stop && !isWavelengthStop(reported?.state) ? { state: stop } : reported;
  const rippleUrl = safeHttpsUrl(text(body["ripple_url"]));
  const hermesMeetingsUrl = safeHttpsUrl(text(body["hermes_meetings_url"]));
  const warmPaths = mapList(body["warm_paths"], toWarmPath);
  const activeRepos = mapList(body["active_repos"], toRepoName);
  const owedThreads = mapList(body["owed_threads"], toOwedThread);
  return {
    socialAccounts: mapList(body["identities"], toIdentity),
    ...(rippleUrl ? { rippleUrl } : {}),
    ...(hermesMeetingsUrl ? { hermesMeetingsUrl } : {}),
    ...(reciprocity === undefined ? {} : { reciprocity }),
    ...(warmPaths.length === 0 ? {} : { warmPaths }),
    ...(activeRepos.length === 0 ? {} : { activeRepos }),
    ...(owedThreads.length === 0 ? {} : { owedThreads }),
  };
};

/** Maps `POST /api/v1/draft-dm`. Links are re-checked here, so the server never trusts them. */
export const mapWavelengthDraft = (body: unknown): DraftResponse => {
  if (!isRecord(body)) return null;
  const stopped = stopState(body);
  if (stopped) return { stopped };
  const draft = text(body["draft"]);
  const recipient = text(body["recipient"]);
  if (draft === undefined || recipient === undefined) return null;
  const rawLink = text(body["deep_link"]);
  const deepLink = rawLink?.startsWith("mailto:") === true ? rawLink : safeHttpsUrl(rawLink);
  const beeper = text(body["beeper_uri"]);
  return {
    platform: toProvider(body["platform"]),
    recipient,
    draft,
    deepLink,
    beeperUri: beeper?.startsWith("beeper://") === true ? beeper : null,
    reciprocityWarning: text(body["reciprocity_warning"]) ?? null,
  };
};

const validRepo = (repo: string) =>
  /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/iu.test(repo);

const stringList = (value: unknown) => mapList(value, (item) => text(item) ?? null);
const nonNegative = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

function readItems<T>(body: unknown, parse: (row: Record<string, unknown>) => T | null) {
  if (!isRecord(body) || !Array.isArray(body["items"])) return null;
  const rows = mapList(body["items"], (row) => (isRecord(row) ? parse(row) : null));
  return rows.length === 0 && body["items"].length > 0 ? null : rows;
}

function mapFeed(owed: unknown, pulse: unknown, radar: unknown): WavelengthFeed {
  return {
    owed: readItems(owed, (row) => {
      const who = text(row["who"]);
      if (!who || row["status"] !== "open") return null;
      return {
        who,
        repo: text(row["repo"]) ?? "",
        threadUrl: safeHttpsUrl(text(row["thread_url"])),
      };
    }),
    pulse: readItems(pulse, (row) => {
      const handle = text(row["handle"])?.replace(/^@/u, "");
      const score = nonNegative(row["score"]);
      if (!handle || score === null) return null;
      return {
        handle,
        score,
        label: text(row["label"]) ?? "",
        activeRepos: stringList(row["active_repos"]).filter(validRepo),
        recentCommits: nonNegative(row["recent_commits"]) ?? 0,
        summary: text(row["summary"]) ?? "",
      };
    }),
    radar: readItems(radar, (row) => {
      const repo = text(row["repo"]);
      const score = nonNegative(row["score"]);
      const stars = nonNegative(row["stars"]);
      if (!repo || !validRepo(repo) || score === null || stars === null) return null;
      return {
        repo,
        score,
        stars,
        description: text(row["description"]) ?? "",
        discoveredAt: text(row["discovered_at"]) ?? "",
      };
    }),
  };
}

function mapPlaybook(body: unknown, repo: string): WavelengthPlaybook | null {
  if (
    !isRecord(body) ||
    body["found"] !== true ||
    text(body["repo"])?.toLowerCase() !== repo.toLowerCase()
  )
    return null;
  const status = stopState(body);
  return {
    repo,
    ...(status ? { status } : {}),
    maxOpenPrs: nonNegative(body["max_open_prs"]),
    defaultBranch: text(body["default_branch"]) ?? "",
    rules: stringList(body["rules"]),
    bans: stringList(body["bans"]),
    reviewers: stringList(body["reviewers"]),
    updatedAt: text(body["updated_at"]) ?? "",
  };
}

export interface WavelengthClientOptions {
  readonly baseUrl?: string | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly backoffMs?: number | undefined;
}

export const makeWavelengthClient = (options: WavelengthClientOptions = {}): WavelengthClient => {
  const baseUrl = (options.baseUrl?.trim() || WAVELENGTH_DEFAULT_URL).replace(/\/+$/u, "");
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? WAVELENGTH_TIMEOUT_MS;
  const backoffMs = options.backoffMs ?? WAVELENGTH_BACKOFF_MS;
  let downUntil = 0;

  // Opening or refreshing the feed is an explicit retry. One failed list must not
  // suppress the other two or disable profile lookups on a healthy server.
  const request = async (
    path: string,
    init?: RequestInit,
    background = true,
  ): Promise<unknown | null> => {
    if (background && now() < downUntil) return null;
    try {
      const response = await doFetch(`${baseUrl}${path}`, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      // A 404 means "no such person", not "service down".
      if (!response.ok) {
        if (background && response.status >= 500) downUntil = now() + backoffMs;
        if (response.status === 403 || response.status === 409) {
          const body: unknown = await response.json().catch(() => null);
          const status = isRecord(body) ? stopState(body) : undefined;
          if (status) return { status };
        }
        return null;
      }
      const data: unknown = await response.json();
      downUntil = 0;
      return data;
    } catch {
      if (background) downUntil = now() + backoffMs;
      return null;
    }
  };

  return {
    feed: async () => {
      const [owed, pulse, radar] = await Promise.all([
        request("/api/v1/owed?limit=50", undefined, false),
        request("/api/v1/pulse?limit=30", undefined, false),
        request("/api/v1/radar?limit=30", undefined, false),
      ]);
      return mapFeed(owed, pulse, radar);
    },
    playbook: async (repo) => {
      if (!validRepo(repo)) return null;
      return mapPlaybook(await request("/api/v1/repo/" + repo + "/playbook"), repo);
    },
    who: async (login) =>
      mapWavelengthWho(await request(`/api/v1/who/${encodeURIComponent(login)}?platform=github`)),
    draftDm: async (input) => {
      const explicitHandle = text(input.handle)?.replace(/^@+/u, "");
      const loginHandle = input.login.trim().replace(/^@+/u, "");
      const handle = explicitHandle ?? loginHandle;
      const contextParts = [
        input.issueNumber !== undefined
          ? `issue #${input.issueNumber}${input.issueTitle ? `: ${input.issueTitle}` : ""}`
          : undefined,
        text(input.note),
      ].filter((part): part is string => part !== undefined);
      const payload = {
        handle,
        platform: input.platform,
        source_platform: explicitHandle !== undefined ? input.platform : "github",
        ...(text(input.repo) === undefined ? {} : { repo: text(input.repo) }),
        ...(input.prNumber === undefined ? {} : { pr_number: input.prNumber }),
        ...(text(input.prTitle) === undefined ? {} : { pr_title: text(input.prTitle) }),
        ...(contextParts.length === 0 ? {} : { context: contextParts.join(" - ") }),
      };
      return mapWavelengthDraft(
        await request("/api/v1/draft-dm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
    },
  };
};

export const withWavelength = (
  base: Omit<CollaboratorProfile, "wavelengthConnected" | "socialAccounts"> & {
    readonly socialAccounts: ReadonlyArray<SocialAccountLink>;
  },
  enrichment: WavelengthEnrichment | null,
): CollaboratorProfile => {
  if (enrichment === null) return { ...base, wavelengthConnected: false };
  const seen = new Set(
    base.socialAccounts.map((link) => `${link.provider}:${link.url.toLowerCase()}`),
  );
  const extra = enrichment.socialAccounts.filter(
    (link) => !seen.has(`${link.provider}:${link.url.toLowerCase()}`),
  );
  return {
    ...base,
    socialAccounts: [...base.socialAccounts, ...extra],
    wavelengthConnected: true,
    ...(enrichment.rippleUrl ? { rippleUrl: enrichment.rippleUrl } : {}),
    ...(enrichment.hermesMeetingsUrl ? { hermesMeetingsUrl: enrichment.hermesMeetingsUrl } : {}),
    ...(enrichment.reciprocity === undefined ? {} : { reciprocity: enrichment.reciprocity }),
    ...(enrichment.warmPaths === undefined ? {} : { warmPaths: enrichment.warmPaths }),
    ...(enrichment.activeRepos === undefined ? {} : { activeRepos: enrichment.activeRepos }),
    ...(enrichment.owedThreads === undefined ? {} : { owedThreads: enrichment.owedThreads }),
  };
};
