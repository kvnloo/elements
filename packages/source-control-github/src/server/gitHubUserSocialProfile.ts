import type { GitHubSocialProfile, SocialAccountLink, SocialProvider } from "@t3tools/contracts";

/** The slice of the generated `UserSocialProfile` result the normalizer reads. */
export interface RawGitHubUserProfile {
  readonly login: string;
  readonly name?: string | null | undefined;
  readonly avatarUrl: string;
  readonly url: string;
  readonly bio?: string | null | undefined;
  readonly company?: string | null | undefined;
  readonly location?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly twitterUsername?: string | null | undefined;
  readonly websiteUrl?: string | null | undefined;
  readonly followers?: { readonly totalCount: number } | undefined;
  readonly following?: { readonly totalCount: number } | undefined;
  readonly status?:
    | { readonly message?: string | null | undefined; readonly emoji?: string | null | undefined }
    | null
    | undefined;
  readonly sponsorsListing?: { readonly url: string } | null | undefined;
  readonly socialAccounts?:
    | {
        readonly nodes?:
          | ReadonlyArray<
              | {
                  readonly provider: string;
                  readonly displayName: string;
                  readonly url: string;
                }
              | null
              | undefined
            >
          | null
          | undefined;
      }
    | undefined;
}

const PROVIDER_BY_GITHUB: Readonly<Record<string, SocialProvider>> = {
  TWITTER: "x",
  LINKEDIN: "linkedin",
  YOUTUBE: "youtube",
  BLUESKY: "bluesky",
  MASTODON: "mastodon",
  HOMETOWN: "mastodon",
  TWITCH: "twitch",
  INSTAGRAM: "instagram",
  FACEBOOK: "facebook",
  REDDIT: "reddit",
};

const nonEmpty = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** Parses `value` as an http(s) URL; anything else, including `javascript:`, is null. */
const parseWebUrl = (value: string): URL | null => {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
};

const providerFor = (githubProvider: string, url: URL): SocialProvider => {
  const mapped = PROVIDER_BY_GITHUB[githubProvider];
  if (mapped !== undefined) return mapped;
  const host = url.hostname.toLowerCase();
  if (host === "discord.com" || host === "discord.gg" || host.endsWith(".discord.com")) {
    return "discord";
  }
  return "generic";
};

const stripAt = (value: string): string => value.replace(/^@+/u, "");

const handleFromUrl = (provider: SocialProvider, url: URL): string | undefined => {
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  const first = segments[0];
  if (first === undefined) return undefined;
  switch (provider) {
    case "x":
    case "instagram":
    case "twitch":
    case "bluesky":
      return stripAt(first);
    case "linkedin":
    case "reddit":
      return segments[1] === undefined ? stripAt(first) : stripAt(segments[1]);
    case "youtube":
      return first.startsWith("@") ? stripAt(first) : segments[1];
    case "mastodon":
      return first.startsWith("@") ? `${stripAt(first)}@${url.hostname}` : undefined;
    default:
      return undefined;
  }
};

/** Same account regardless of scheme, `www.`, query, fragment and trailing slashes. */
export const socialUrlKey = (value: string): string => {
  const url = parseWebUrl(value);
  if (url === null) return value.trim().toLowerCase();
  const host = url.hostname.toLowerCase().replace(/^www\./u, "");
  const path = url.pathname.replace(/\/+$/u, "").toLowerCase();
  return `${host}${path}`;
};

/**
 * Turns GitHub's profile into one list of links. GitHub repeats itself: `twitterUsername` is
 * usually also a TWITTER social account, and `websiteUrl` can also be a social account's URL.
 * Each account appears once, with GitHub first, then accounts in the order GitHub lists them.
 */
export const normalizeUserSocialProfile = (raw: RawGitHubUserProfile): GitHubSocialProfile => {
  const links: SocialAccountLink[] = [];
  const seenUrls = new Set<string>();
  const seenHandles = new Set<string>();

  const add = (link: SocialAccountLink): void => {
    const urlKey = `${link.provider}:${socialUrlKey(link.url)}`;
    const handleKey =
      link.handle === undefined ? null : `${link.provider}:@${link.handle.toLowerCase()}`;
    if (seenUrls.has(urlKey) || (handleKey !== null && seenHandles.has(handleKey))) return;
    seenUrls.add(urlKey);
    if (handleKey !== null) seenHandles.add(handleKey);
    links.push(link);
  };

  const githubUrl = parseWebUrl(raw.url);
  if (githubUrl !== null) {
    add({
      provider: "github",
      displayName: raw.login,
      url: githubUrl.toString(),
      handle: raw.login,
      source: "github",
    });
  }

  for (const node of raw.socialAccounts?.nodes ?? []) {
    if (node === null || node === undefined) continue;
    const url = parseWebUrl(node.url);
    if (url === null) continue;
    const provider = providerFor(node.provider, url);
    const handle = handleFromUrl(provider, url);
    add({
      provider,
      displayName: nonEmpty(node.displayName) ?? handle ?? url.hostname,
      url: url.toString(),
      ...(handle === undefined ? {} : { handle }),
      source: "github",
    });
  }

  const twitter = nonEmpty(raw.twitterUsername);
  if (twitter !== null) {
    const handle = stripAt(twitter);
    add({
      provider: "x",
      displayName: `@${handle}`,
      url: `https://x.com/${encodeURIComponent(handle)}`,
      handle,
      source: "github",
    });
  }

  const websiteRaw = nonEmpty(raw.websiteUrl);
  const website =
    websiteRaw === null ? null : (parseWebUrl(websiteRaw) ?? parseWebUrl(`https://${websiteRaw}`));
  if (website !== null) {
    // A website that is really a listed social account stays under that account's provider.
    const duplicatesAccount = links.some(
      (link) =>
        link.provider !== "github" && socialUrlKey(link.url) === socialUrlKey(website.toString()),
    );
    if (!duplicatesAccount) {
      add({
        provider: "website",
        displayName: website.hostname.replace(/^www\./u, ""),
        url: website.toString(),
        source: "github",
      });
    }
  }

  const email = nonEmpty(raw.email);
  if (email !== null && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(email)) {
    add({
      provider: "email",
      displayName: email,
      url: `mailto:${email}`,
      handle: email,
      source: "github",
    });
  }

  const statusMessage = nonEmpty(raw.status?.message);
  const statusEmoji = nonEmpty(raw.status?.emoji);
  return {
    login: raw.login,
    name: nonEmpty(raw.name),
    avatarUrl: raw.avatarUrl,
    url: raw.url,
    bio: nonEmpty(raw.bio),
    company: nonEmpty(raw.company),
    location: nonEmpty(raw.location),
    followers: raw.followers?.totalCount ?? 0,
    following: raw.following?.totalCount ?? 0,
    status:
      statusMessage === null && statusEmoji === null
        ? null
        : { message: statusMessage, emoji: statusEmoji },
    sponsorsUrl: nonEmpty(raw.sponsorsListing?.url),
    socialAccounts: links,
  };
};
