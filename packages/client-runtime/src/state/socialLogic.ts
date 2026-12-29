import { isWavelengthStop } from "@t3tools/contracts";
import type {
  CollaboratorProfile,
  DraftDmInput,
  SocialAccountLink,
  SocialProvider,
  WavelengthWarmPath,
  WavelengthFeed,
  WavelengthPlaybook,
} from "@t3tools/contracts";

/** Presentation logic shared by the web and mobile Collaborator Cards. Nothing here sends a message. */

const SOCIAL_PROVIDER_LABELS: Record<SocialProvider, string> = {
  github: "GitHub",
  x: "X",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  discord: "Discord",
  twitch: "Twitch",
  instagram: "Instagram",
  facebook: "Facebook",
  reddit: "Reddit",
  website: "Website",
  email: "Email",
  generic: "Link",
};

/** Providers a person can be messaged on. Websites and video channels are not inboxes. */
const DM_PROVIDERS: ReadonlySet<SocialProvider> = new Set([
  "github",
  "x",
  "linkedin",
  "bluesky",
  "mastodon",
  "discord",
  "instagram",
  "facebook",
  "reddit",
  "twitch",
  "email",
]);

/** First match wins when choosing which platform a draft starts on. */
const DM_PREFERENCE: readonly SocialProvider[] = [
  "x",
  "bluesky",
  "mastodon",
  "linkedin",
  "discord",
  "email",
  "github",
];

export function providerLabel(provider: SocialProvider): string {
  return SOCIAL_PROVIDER_LABELS[provider];
}

/** Only web and mail links may be opened from a profile. Anything else is dropped. */
export function safeExternalHref(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password) return null;
    return url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Accounts shown as pills: safe links only, GitHub first, order otherwise kept. */
export function visibleAccounts(accounts: readonly SocialAccountLink[]): SocialAccountLink[] {
  return accounts
    .filter((account) => safeExternalHref(account.url) !== null)
    .sort((a, b) => Number(b.provider === "github") - Number(a.provider === "github"));
}

export function dmPlatforms(accounts: readonly SocialAccountLink[]): SocialAccountLink[] {
  const seen = new Set<SocialProvider>();
  const result: SocialAccountLink[] = [];
  for (const account of visibleAccounts(accounts)) {
    if (!DM_PROVIDERS.has(account.provider) || seen.has(account.provider)) continue;
    seen.add(account.provider);
    result.push(account);
  }
  return result;
}

export function defaultDmPlatform(
  accounts: readonly SocialAccountLink[],
): SocialAccountLink | null {
  const options = dmPlatforms(accounts);
  for (const provider of DM_PREFERENCE) {
    const match = options.find((account) => account.provider === provider);
    if (match !== undefined) return match;
  }
  return options[0] ?? null;
}

export interface CollaboratorSubject {
  readonly repositoryFullName?: string | undefined;
  readonly pullRequest?: { readonly number: number; readonly title: string } | undefined;
  readonly issue?: { readonly number: number; readonly title: string } | undefined;
}

export function buildDraftRequest(input: {
  readonly login: string;
  readonly displayName?: string | null;
  readonly account: SocialAccountLink;
  readonly subject?: CollaboratorSubject | undefined;
  readonly note?: string | undefined;
}): DraftDmInput {
  const { account, subject } = input;
  return {
    login: input.login,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    platform: account.provider,
    ...(account.handle ? { handle: account.handle } : {}),
    url: account.url,
    ...(subject?.repositoryFullName ? { repo: subject.repositoryFullName } : {}),
    ...(subject?.pullRequest
      ? { prNumber: subject.pullRequest.number, prTitle: subject.pullRequest.title }
      : {}),
    ...(subject?.issue
      ? { issueNumber: subject.issue.number, issueTitle: subject.issue.title }
      : {}),
    ...(input.note ? { note: input.note } : {}),
  };
}

export type ReciprocityTone = "good" | "caution" | "blocked" | "neutral";

export function reciprocityTone(state: string | undefined): ReciprocityTone {
  const key = (state ?? "").toUpperCase();
  if (isWavelengthStop(key)) return "blocked";
  if (key === "COOLDOWN_30D" || key === "AWAITING_RECIP") return "caution";
  if (key === "WARM_BRIDGE" || key === "PUBLIC_RECIP") return "good";
  return "neutral";
}

export function reciprocityLabel(state: string): string {
  return state.replace(/_/gu, " ").toUpperCase();
}

export function warmPathLabel(path: WavelengthWarmPath): string {
  const hops = `${path.hops} ${path.hops === 1 ? "hop" : "hops"}`;
  return path.via ? `${hops} via ${path.via}` : hops;
}

/** The closest known route first. */
export function bestWarmPath(
  paths: readonly WavelengthWarmPath[] | undefined,
): WavelengthWarmPath | null {
  if (paths === undefined || paths.length === 0) return null;
  return [...paths].sort((a, b) => a.hops - b.hops)[0] ?? null;
}

export function formatFollowers(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1).replace(/\.0$/u, "")}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1).replace(/\.0$/u, "")}k`;
  return String(count);
}

export function hasWavelengthStrip(profile: CollaboratorProfile | null): boolean {
  if (profile === null || !profile.wavelengthConnected) return false;
  return (
    profile.reciprocity !== undefined ||
    (profile.warmPaths?.length ?? 0) > 0 ||
    (profile.activeRepos?.length ?? 0) > 0
  );
}

export function collaborationLinks(profile: CollaboratorProfile | null) {
  if (!profile || isWavelengthStop(profile.reciprocity?.state)) return [];
  return [
    { label: "Ripple", url: profile.rippleUrl },
    { label: "Hermes Meetings", url: profile.hermesMeetingsUrl },
  ].flatMap(({ label, url }) => {
    const href = safeExternalHref(url);
    if (!href?.startsWith("https://")) return [];
    return [{ label, href }];
  });
}

export function isContactBlocked(state: string | undefined): boolean {
  return reciprocityTone(state) === "blocked";
}

/** Keep the newest occurrence of each open conversation in Wavelength order. */
export function replyLinks(threads: CollaboratorProfile["owedThreads"]) {
  const seen = new Set<string>();
  return (threads ?? []).flatMap(({ summary, url }) => {
    const href = safeExternalHref(url);
    if (!href?.startsWith("https://") || seen.has(href)) return [];
    const target = new URL(href);
    seen.add(href);
    const number = target.pathname.match(/\/(?:issues|pull|discussions)\/(\d+)\/?$/u)?.[1];
    return [{ href, label: number ? summary + " #" + number : summary }];
  });
}

/** Update compose parameters without changing the destination or leaking edits into profile links. */
export function draftHref(raw: string | null | undefined, text: string, beeper = false) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    if (beeper) {
      if (url.protocol !== "beeper:" || !["compose", "chat"].includes(url.hostname)) return null;
      url.searchParams.set(url.hostname === "chat" ? "draft" : "text", text);
    } else if (url.protocol === "mailto:") {
      url.searchParams.set("body", text);
    } else if (url.protocol === "https:") {
      if (
        url.origin === "https://x.com" &&
        url.pathname === "/messages/compose" &&
        url.searchParams.has("text")
      )
        url.searchParams.set("text", text);
    } else return null;
    if (url.protocol === "mailto:") url.search = url.search.replace(/\+/gu, "%20");
    return url.toString();
  } catch {
    return null;
  }
}

export const WAVELENGTH_TABS = [
  {
    value: "owed",
    label: "Inbox",
    title: "Owed replies",
    empty: "You’re caught up. No open replies.",
  },
  { value: "pulse", label: "Pulse", title: "Hot builders", empty: "No recent builder activity." },
  {
    value: "radar",
    label: "Radar",
    title: "Day-0 repositories",
    empty: "No new repositories discovered.",
  },
] as const;

const WAVELENGTH_SETUP =
  "Run wavelength serve on the connected machine, then refresh. Elements uses port 7742 unless WAVELENGTH_API_URL is set on the server.";

export interface WavelengthRow {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly detail: string;
  readonly href?: string | undefined;
  readonly actor?: { login: string; name: null; avatarUrl: null };
  readonly repo?: string | undefined;
}

function day(value: string) {
  return value.match(/^\d{4}-\d{2}-\d{2}/u)?.[0];
}

function wavelengthRows(feed: WavelengthFeed, tab: keyof WavelengthFeed): WavelengthRow[] | null {
  switch (tab) {
    case "owed": {
      if (!feed.owed) return null;
      const seen = new Set<string>();
      return feed.owed.flatMap(({ who, repo, threadUrl }, index) => {
        const link = replyLinks([
          { summary: repo || "Thread", ...(threadUrl ? { url: threadUrl } : {}) },
        ])[0];
        if (link && seen.has(link.href)) return [];
        if (link) seen.add(link.href);
        return [
          {
            key: link?.href ?? String(index),
            title: link?.label ?? (repo || "Thread"),
            description: "Reply to " + who,
            detail: link ? "" : "Link unavailable",
            href: link?.href,
          },
        ];
      });
    }
    case "pulse":
      return (
        feed.pulse?.map(({ handle, activeRepos, summary, recentCommits, label, score }) => ({
          key: handle,
          title: "@" + handle,
          description: summary || recentCommits + (recentCommits === 1 ? " commit" : " commits"),
          detail: [label, "Score " + score, activeRepos.slice(0, 3).join(", ")]
            .filter(Boolean)
            .join(" · "),
          ...(handle !== "ghost" && /^[a-z0-9][a-z0-9-]{0,38}$/iu.test(handle)
            ? {
                actor: { login: handle, name: null, avatarUrl: null },
                repo: activeRepos.length === 1 ? activeRepos[0] : undefined,
              }
            : {}),
        })) ?? null
      );
    case "radar":
      return (
        feed.radar?.map(({ repo, stars, score, description, discoveredAt }) => ({
          key: repo,
          title: repo,
          description,
          detail: [stars + (stars === 1 ? " star" : " stars"), "Score " + score, day(discoveredAt)]
            .filter(Boolean)
            .join(" · "),
          href: "https://github.com/" + repo,
        })) ?? null
      );
  }
}

export function wavelengthView(
  query: { readonly data: WavelengthFeed | null; readonly error: string | null },
  tab: keyof WavelengthFeed,
) {
  const feed = query.error ? null : query.data;
  const tabs = WAVELENGTH_TABS.map((item) => ({
    ...item,
    rows: feed && wavelengthRows(feed, item.value),
  }));
  const active = tabs.find(({ value }) => value === tab) ?? tabs[0]!;
  const available = tabs.filter(({ rows }) => rows !== null).length;
  let status = "Connected";
  let message: string = active.empty;
  if (!feed) {
    status = query.error ?? "Connecting…";
    message = query.error ? "Check your environment connection and permissions." : "Loading feeds…";
  } else if (available === 0) {
    status = "Wavelength unavailable";
    message = WAVELENGTH_SETUP;
  } else if (available < tabs.length) {
    status = "Some feeds unavailable";
    if (!active.rows) message = "Couldn’t load " + active.label + ". Refresh to try again.";
  }
  return { tabs, title: active.title, rows: active.rows, status, message };
}

export function playbookContent(book: WavelengthPlaybook) {
  const summary = [
    book.status && reciprocityLabel(book.status),
    book.defaultBranch && "Base " + book.defaultBranch,
    book.maxOpenPrs !== null && "Open PR limit " + book.maxOpenPrs,
  ]
    .filter(Boolean)
    .join(" · ");
  const lines = [
    ...book.rules,
    ...book.bans.map((ban) => "Avoid " + ban),
    book.reviewers.length
      ? "Reviewers · " + book.reviewers.map((who) => "@" + who.replace(/^@/u, "")).join(", ")
      : "",
    day(book.updatedAt) && "Updated " + day(book.updatedAt),
  ].filter((line): line is string => Boolean(line));
  return { summary, lines: Array.from(new Set(lines)) };
}
