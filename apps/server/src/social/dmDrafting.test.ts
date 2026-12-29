import { describe, expect, it } from "@effect/vitest";
import type { DraftDmInput } from "@t3tools/contracts";

import {
  buildBeeperUri,
  buildDeepLink,
  buildDraft,
  draftDmLocally,
  reciprocityWarningFor,
  resolveHandle,
  safeHttpsUrl,
} from "./dmDrafting.ts";

const pr: DraftDmInput = {
  login: "octo",
  displayName: "Octo Cat",
  platform: "x",
  handle: "@octo",
  repo: "acme/widgets",
  prNumber: 42,
  prTitle: "Fix flaky retry",
};

describe("safeHttpsUrl", () => {
  it("keeps https and upgrades http", () => {
    expect(safeHttpsUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeHttpsUrl("http://example.com/a")).toBe("https://example.com/a");
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "vbscript:x",
    "blob:https://example.com/id",
    "https://user:pw@example.com/",
    "not a url",
    "",
  ])("refuses %s", (value) => {
    expect(safeHttpsUrl(value)).toBeNull();
  });

  it("is null for missing input", () => {
    expect(safeHttpsUrl(undefined)).toBeNull();
  });
});

describe("resolveHandle", () => {
  it("prefers the explicit handle without its @", () => {
    expect(resolveHandle({ platform: "x", handle: "@octo", login: "o" })).toBe("octo");
  });
  it("falls back to the first path segment of the profile URL", () => {
    expect(
      resolveHandle({ platform: "bluesky", url: "https://bsky.app/profile/octo.dev", login: "o" }),
    ).toBe("octo.dev");
    expect(resolveHandle({ platform: "x", url: "https://x.com/octo", login: "o" })).toBe("octo");
  });
  it("uses the login for GitHub", () => {
    expect(resolveHandle({ platform: "github", login: "octo" })).toBe("octo");
  });
});

describe("buildDraft", () => {
  it("is grounded in the PR and has no em dashes", () => {
    const draft = buildDraft(pr);
    expect(draft).toContain("Hi Octo,");
    expect(draft).toContain('PR #42 "Fix flaky retry" on acme/widgets');
    expect(draft).not.toContain("—");
  });
  it("is grounded in an issue", () => {
    const draft = buildDraft({
      login: "octo",
      platform: "email",
      repo: "acme/widgets",
      issueNumber: 7,
      issueTitle: "Crash on start",
    });
    expect(draft).toContain("Hi octo,");
    expect(draft).toContain('issue #7 "Crash on start" on acme/widgets');
  });
  it("includes the note and clips a long title", () => {
    const draft = buildDraft({
      ...pr,
      prTitle: "t".repeat(300),
      note: "Your retry approach helped us.",
    });
    expect(draft).toContain("Your retry approach helped us.");
    expect(draft.split("\n")[2]?.length).toBeLessThan(200);
  });
  it("still reads well with no PR or issue", () => {
    expect(buildDraft({ login: "octo", platform: "x" })).toContain("your work on GitHub");
  });
});

describe("buildDeepLink", () => {
  const common = { login: "octo", subject: "S", body: "B" };
  it("opens the X profile for a handle and compose without one", () => {
    expect(buildDeepLink({ ...common, platform: "x", handle: "@octo" })).toBe("https://x.com/octo");
    expect(buildDeepLink({ ...common, platform: "x" })).toBe("https://x.com/messages/compose");
  });
  it("uses the profile URL for linkedin and bluesky", () => {
    expect(
      buildDeepLink({ ...common, platform: "linkedin", url: "https://linkedin.com/in/octo" }),
    ).toBe("https://linkedin.com/in/octo");
    expect(buildDeepLink({ ...common, platform: "bluesky" })).toBeNull();
  });
  it("builds an encoded mailto", () => {
    const link = buildDeepLink({
      ...common,
      platform: "email",
      handle: "octo@example.com",
      subject: "Re: a&b",
      body: "Hi there\nbye",
    });
    expect(link).toBe("mailto:octo@example.com?subject=Re%3A%20a%26b&body=Hi%20there%0Abye");
  });
  it("refuses a mailto address that could inject headers", () => {
    expect(
      buildDeepLink({ ...common, platform: "email", handle: "a@b.co?bcc=evil@x.co" }),
    ).toBeNull();
    expect(buildDeepLink({ ...common, platform: "email", handle: "no-at-sign" })).toBeNull();
  });
  it("refuses unsafe URLs for discord, mastodon and websites", () => {
    for (const platform of ["discord", "mastodon", "website"] as const) {
      expect(buildDeepLink({ ...common, platform, url: "javascript:alert(1)" })).toBeNull();
      expect(buildDeepLink({ ...common, platform, url: "data:text/html,x" })).toBeNull();
      expect(buildDeepLink({ ...common, platform, url: "http://example.com/x" })).toBe(
        "https://example.com/x",
      );
    }
  });
});

describe("buildBeeperUri", () => {
  it("encodes the draft for bridged networks", () => {
    expect(buildBeeperUri({ platform: "x", login: "o", handle: "octo", body: "a b&c" })).toBe(
      "beeper://compose?network=twitter&handle=octo&text=a%20b%26c",
    );
  });
  it("is null for unbridged platforms and for a missing handle", () => {
    expect(buildBeeperUri({ platform: "website", login: "o", handle: "x", body: "b" })).toBeNull();
    expect(buildBeeperUri({ platform: "linkedin", login: "o", body: "b" })).toBeNull();
  });
});

describe("reciprocityWarningFor", () => {
  it("warns for cooldown and do-not-contact only", () => {
    expect(reciprocityWarningFor("cooldown_30d")).toContain("30 days");
    expect(reciprocityWarningFor("DO_NOT_CONTACT")).toContain("do not contact");
    expect(reciprocityWarningFor("VALUE_SHIPPED")).toBeNull();
    expect(reciprocityWarningFor(undefined)).toBeNull();
  });
});

describe("draftDmLocally", () => {
  it("returns every field the card needs", () => {
    const result = draftDmLocally(pr, "COOLDOWN_30D");
    expect(result).toMatchObject({
      platform: "x",
      recipient: "Octo Cat (@octo)",
      deepLink: "https://x.com/octo",
    });
    expect(result.beeperUri).toContain("beeper://compose");
    expect(result.reciprocityWarning).not.toBeNull();
  });
});
