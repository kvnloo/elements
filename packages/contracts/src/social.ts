import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Fork-owned social contracts: GitHub social profile discovery for the Collaborator Card, and the
 * draft-only DM helper. Nothing here sends a message. A draft is text plus links the person opens.
 */
export const SocialProvider = Schema.Literals([
  "github",
  "x",
  "linkedin",
  "youtube",
  "bluesky",
  "mastodon",
  "discord",
  "twitch",
  "instagram",
  "facebook",
  "reddit",
  "website",
  "email",
  "generic",
]);
export type SocialProvider = typeof SocialProvider.Type;

export const SocialAccountLink = Schema.Struct({
  provider: SocialProvider,
  displayName: Schema.String,
  url: Schema.String,
  handle: Schema.optional(Schema.String),
  source: Schema.Literals(["github", "wavelength"]),
  proof: Schema.optional(Schema.String),
});
export type SocialAccountLink = typeof SocialAccountLink.Type;

export const SocialProfileStatus = Schema.Struct({
  message: Schema.NullOr(Schema.String),
  emoji: Schema.NullOr(Schema.String),
});
export type SocialProfileStatus = typeof SocialProfileStatus.Type;

/** The public GitHub profile, normalized. Social links are deduplicated and ordered. */
export const GitHubSocialProfile = Schema.Struct({
  login: Schema.String,
  name: Schema.NullOr(Schema.String),
  avatarUrl: Schema.String,
  url: Schema.String,
  bio: Schema.NullOr(Schema.String),
  company: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  followers: Schema.Number,
  following: Schema.Number,
  status: Schema.NullOr(SocialProfileStatus),
  sponsorsUrl: Schema.NullOr(Schema.String),
  socialAccounts: Schema.Array(SocialAccountLink),
});
export type GitHubSocialProfile = typeof GitHubSocialProfile.Type;

export const WavelengthReciprocityState = Schema.String;

export function isWavelengthStop(state: string | undefined) {
  const key = state?.trim().toUpperCase();
  return key === "HARD_STOP" || key === "PROJECT_PAUSED" || key === "DO_NOT_CONTACT";
}

export const WavelengthWarmPath = Schema.Struct({
  hops: Schema.Number,
  via: Schema.NullOr(Schema.String),
  summary: Schema.optional(Schema.String),
  evidenceUrls: Schema.optional(Schema.Array(Schema.String)),
});
export type WavelengthWarmPath = typeof WavelengthWarmPath.Type;

export const WavelengthReciprocity = Schema.Struct({
  state: WavelengthReciprocityState,
  detail: Schema.optional(Schema.String),
});
export type WavelengthReciprocity = typeof WavelengthReciprocity.Type;

export const WavelengthOwedThread = Schema.Struct({
  summary: Schema.String,
  url: Schema.optional(Schema.String),
});
export type WavelengthOwedThread = typeof WavelengthOwedThread.Type;

export const CollaboratorProfileInput = Schema.Struct({
  login: TrimmedNonEmptyString,
  repositoryFullName: Schema.optional(TrimmedNonEmptyString),
});
export type CollaboratorProfileInput = typeof CollaboratorProfileInput.Type;

/** `profile` is null when GitHub does not know the login or the server has no GitHub access. */
export const CollaboratorProfile = Schema.Struct({
  login: Schema.String,
  profile: Schema.NullOr(GitHubSocialProfile),
  /** GitHub accounts merged with accounts Wavelength knows about. */
  socialAccounts: Schema.Array(SocialAccountLink),
  wavelengthConnected: Schema.Boolean,
  rippleUrl: Schema.optional(Schema.String),
  hermesMeetingsUrl: Schema.optional(Schema.String),
  reciprocity: Schema.optional(WavelengthReciprocity),
  warmPaths: Schema.optional(Schema.Array(WavelengthWarmPath)),
  activeRepos: Schema.optional(Schema.Array(Schema.String)),
  owedThreads: Schema.optional(Schema.Array(WavelengthOwedThread)),
});
export type CollaboratorProfile = typeof CollaboratorProfile.Type;

export const DraftDmInput = Schema.Struct({
  login: TrimmedNonEmptyString,
  displayName: Schema.optional(Schema.String),
  platform: SocialProvider,
  handle: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  repo: Schema.optional(Schema.String),
  prNumber: Schema.optional(Schema.Number),
  prTitle: Schema.optional(Schema.String),
  issueNumber: Schema.optional(Schema.Number),
  issueTitle: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
});
export type DraftDmInput = typeof DraftDmInput.Type;

export const DraftDmResult = Schema.Struct({
  platform: SocialProvider,
  recipient: Schema.String,
  draft: Schema.String,
  /** A safe https or mailto link, or null when the platform has no usable one. */
  deepLink: Schema.NullOr(Schema.String),
  beeperUri: Schema.NullOr(Schema.String),
  reciprocityWarning: Schema.NullOr(Schema.String),
});
export type DraftDmResult = typeof DraftDmResult.Type;

export class SocialError extends Schema.TaggedError<SocialError>()("SocialError", {
  operation: Schema.String,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

/** A null feed is unavailable. An empty array means the read succeeded with no items. */
export const WavelengthFeed = Schema.Struct({
  owed: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        who: Schema.String,
        repo: Schema.String,
        threadUrl: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  pulse: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        handle: Schema.String,
        label: Schema.String,
        score: Schema.Number,
        activeRepos: Schema.Array(Schema.String),
        recentCommits: Schema.Number,
        summary: Schema.String,
      }),
    ),
  ),
  radar: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        repo: Schema.String,
        stars: Schema.Number,
        score: Schema.Number,
        description: Schema.String,
        discoveredAt: Schema.String,
      }),
    ),
  ),
});
export type WavelengthFeed = typeof WavelengthFeed.Type;

export const WavelengthPlaybook = Schema.Struct({
  status: Schema.optional(Schema.String),
  repo: Schema.String,
  maxOpenPrs: Schema.NullOr(Schema.Number),
  defaultBranch: Schema.String,
  rules: Schema.Array(Schema.String),
  bans: Schema.Array(Schema.String),
  reviewers: Schema.Array(Schema.String),
  updatedAt: Schema.String,
});
export type WavelengthPlaybook = typeof WavelengthPlaybook.Type;
