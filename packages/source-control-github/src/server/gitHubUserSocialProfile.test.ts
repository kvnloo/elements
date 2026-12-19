import { describe, expect, it } from "@effect/vitest";

import { normalizeUserSocialProfile, socialUrlKey } from "./gitHubUserSocialProfile.ts";

const base = {
  login: "octo",
  name: " Octo Cat ",
  avatarUrl: "https://avatars.githubusercontent.com/u/1",
  url: "https://github.com/octo",
};

describe("normalizeUserSocialProfile", () => {
  it("lists GitHub first and keeps GitHub's own account order", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      socialAccounts: {
        nodes: [
          { provider: "LINKEDIN", displayName: "Octo", url: "https://www.linkedin.com/in/octo/" },
          { provider: "BLUESKY", displayName: "octo", url: "https://bsky.app/profile/octo.dev" },
        ],
      },
    });
    expect(profile.name).toBe("Octo Cat");
    expect(profile.socialAccounts.map((link) => link.provider)).toEqual([
      "github",
      "linkedin",
      "bluesky",
    ]);
    expect(profile.socialAccounts[1]?.handle).toBe("octo");
  });

  it("drops twitterUsername when a TWITTER account already names the same handle", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      twitterUsername: "Octo",
      socialAccounts: {
        nodes: [{ provider: "TWITTER", displayName: "@octo", url: "https://twitter.com/octo" }],
      },
    });
    expect(profile.socialAccounts.filter((link) => link.provider === "x")).toHaveLength(1);
  });

  it("adds twitterUsername as an x link when no account covers it", () => {
    const profile = normalizeUserSocialProfile({ ...base, twitterUsername: "@octo" });
    const x = profile.socialAccounts.find((link) => link.provider === "x");
    expect(x).toMatchObject({ url: "https://x.com/octo", handle: "octo", source: "github" });
  });

  it("does not repeat a websiteUrl that is a listed social account", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      websiteUrl: "https://www.linkedin.com/in/octo",
      socialAccounts: {
        nodes: [
          { provider: "LINKEDIN", displayName: "Octo", url: "https://linkedin.com/in/octo/" },
        ],
      },
    });
    expect(profile.socialAccounts.map((link) => link.provider)).toEqual(["github", "linkedin"]);
  });

  it("accepts a website without a scheme and refuses unsafe schemes", () => {
    const bare = normalizeUserSocialProfile({ ...base, websiteUrl: "octo.dev" });
    expect(bare.socialAccounts.find((link) => link.provider === "website")?.url).toBe(
      "https://octo.dev/",
    );
    const unsafe = normalizeUserSocialProfile({
      ...base,
      websiteUrl: "javascript:alert(1)",
      socialAccounts: {
        nodes: [{ provider: "GENERIC", displayName: "x", url: "data:text/html,hi" }],
      },
    });
    expect(unsafe.socialAccounts.map((link) => link.provider)).toEqual(["github"]);
  });

  it("maps Discord URLs and unknown providers", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      socialAccounts: {
        nodes: [
          { provider: "GENERIC", displayName: "chat", url: "https://discord.gg/abc" },
          { provider: "NPM", displayName: "pkg", url: "https://www.npmjs.com/~octo" },
          null,
        ],
      },
    });
    expect(profile.socialAccounts.map((link) => link.provider)).toEqual([
      "github",
      "discord",
      "generic",
    ]);
  });

  it("builds a mastodon handle with its instance", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      socialAccounts: {
        nodes: [{ provider: "MASTODON", displayName: "octo", url: "https://hachyderm.io/@octo" }],
      },
    });
    expect(profile.socialAccounts[1]?.handle).toBe("octo@hachyderm.io");
  });

  it("adds a valid public email as mailto and skips a malformed one", () => {
    const good = normalizeUserSocialProfile({ ...base, email: "octo@example.com" });
    expect(good.socialAccounts.find((link) => link.provider === "email")?.url).toBe(
      "mailto:octo@example.com",
    );
    const bad = normalizeUserSocialProfile({ ...base, email: "not an email" });
    expect(bad.socialAccounts.some((link) => link.provider === "email")).toBe(false);
  });

  it("carries counts, status and sponsors, with nulls for empty text", () => {
    const profile = normalizeUserSocialProfile({
      ...base,
      bio: " ",
      company: "@acme",
      followers: { totalCount: 12 },
      following: { totalCount: 3 },
      status: { message: "Heads down", emoji: null },
      sponsorsListing: { url: "https://github.com/sponsors/octo" },
    });
    expect(profile).toMatchObject({
      bio: null,
      company: "@acme",
      followers: 12,
      following: 3,
      status: { message: "Heads down", emoji: null },
      sponsorsUrl: "https://github.com/sponsors/octo",
    });
    expect(normalizeUserSocialProfile({ ...base, status: { message: "", emoji: "" } }).status).toBe(
      null,
    );
  });
});

describe("socialUrlKey", () => {
  it("ignores scheme, www, query and trailing slash", () => {
    expect(socialUrlKey("http://www.Example.com/Path/?a=1")).toBe(
      socialUrlKey("https://example.com/path"),
    );
  });
});
