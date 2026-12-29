import { describe, expect, it } from "@effect/vitest";
import type { SocialAccountLink } from "@t3tools/contracts";

import {
  bestWarmPath,
  buildDraftRequest,
  collaborationLinks,
  defaultDmPlatform,
  dmPlatforms,
  draftHref,
  formatFollowers,
  hasWavelengthStrip,
  isContactBlocked,
  reciprocityTone,
  replyLinks,
  safeExternalHref,
  visibleAccounts,
  warmPathLabel,
  wavelengthView,
  playbookContent,
} from "./socialLogic.ts";

const account = (provider: SocialAccountLink["provider"], url: string, handle?: string) =>
  ({
    provider,
    displayName: provider,
    url,
    source: "github",
    ...(handle ? { handle } : {}),
  }) as SocialAccountLink;

describe("safeExternalHref", () => {
  it("allows web and mail links and rejects scripts", () => {
    expect(safeExternalHref("https://x.com/octo")).toBe("https://x.com/octo");
    expect(safeExternalHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeExternalHref("javascript:alert(1)")).toBeNull();
    expect(safeExternalHref("data:text/html,hi")).toBeNull();
    expect(safeExternalHref("not a url")).toBeNull();
    expect(safeExternalHref(null)).toBeNull();
  });
});

describe("accounts", () => {
  const accounts = [
    account("website", "https://octo.dev"),
    account("x", "https://x.com/octo", "octo"),
    account("github", "https://github.com/octo"),
    account("generic", "javascript:alert(1)"),
    account("x", "https://x.com/octo2"),
  ];

  it("drops unsafe links and puts GitHub first", () => {
    const visible = visibleAccounts(accounts);
    expect(visible.map((a) => a.provider)).toEqual(["github", "website", "x", "x"]);
  });

  it("offers one DM platform per provider and never a website", () => {
    expect(dmPlatforms(accounts).map((a) => a.provider)).toEqual(["github", "x"]);
  });

  it("starts on the preferred platform and falls back to the first one", () => {
    expect(defaultDmPlatform(accounts)?.provider).toBe("x");
    expect(defaultDmPlatform([account("github", "https://github.com/octo")])?.provider).toBe(
      "github",
    );
    expect(defaultDmPlatform([account("website", "https://octo.dev")])).toBeNull();
  });
});

describe("buildDraftRequest", () => {
  it("carries the pull request or issue context", () => {
    const request = buildDraftRequest({
      login: "octo",
      displayName: "Octo Cat",
      account: account("x", "https://x.com/octo", "octo"),
      subject: {
        repositoryFullName: "acme/widgets",
        pullRequest: { number: 7, title: "Fix widgets" },
      },
    });
    expect(request).toMatchObject({
      login: "octo",
      displayName: "Octo Cat",
      platform: "x",
      handle: "octo",
      repo: "acme/widgets",
      prNumber: 7,
      prTitle: "Fix widgets",
    });
    expect(request).not.toHaveProperty("issueNumber");
  });
});

describe("wavelength presentation", () => {
  it("maps reciprocity states to tones", () => {
    expect(reciprocityTone("COOLDOWN_30D")).toBe("caution");
    expect(reciprocityTone("AWAITING_RECIP")).toBe("caution");
    expect(reciprocityTone("do_not_contact")).toBe("blocked");
    expect(reciprocityTone("WARM_BRIDGE")).toBe("good");
    expect(reciprocityTone("PUBLIC_RECIP")).toBe("good");
    expect(reciprocityTone("VALUE_SHIPPED")).toBe("neutral");
    expect(reciprocityTone(undefined)).toBe("neutral");
    expect(isContactBlocked("DO_NOT_CONTACT")).toBe(true);
    expect(isContactBlocked("PROJECT_PAUSED")).toBe(true);
    expect(isContactBlocked("hard_stop")).toBe(true);
    expect(isContactBlocked("COOLDOWN_30D")).toBe(false);
  });

  it("only offers safe room handoffs for contacts open to outreach", () => {
    const profile = {
      login: "octo",
      profile: null,
      socialAccounts: [],
      wavelengthConnected: true,
      rippleUrl: "https://canvas.example/#abc",
      hermesMeetingsUrl: "https://user@meet.example/",
    };
    expect(collaborationLinks(profile)).toEqual([{ label: "Ripple", href: profile.rippleUrl }]);
    expect(collaborationLinks({ ...profile, rippleUrl: "mailto:octo@example.org" })).toEqual([]);
    expect(collaborationLinks({ ...profile, reciprocity: { state: "HARD_STOP" } })).toEqual([]);
  });

  it("labels the closest warm path", () => {
    const best = bestWarmPath([
      { hops: 3, via: null },
      { hops: 2, via: "Sam" },
    ]);
    expect(best && warmPathLabel(best)).toBe("2 hops via Sam");
    expect(warmPathLabel({ hops: 1, via: null })).toBe("1 hop");
    expect(bestWarmPath([])).toBeNull();
  });

  it("shows the strip only when connected with something to say", () => {
    const base = {
      login: "octo",
      profile: null,
      socialAccounts: [],
      wavelengthConnected: true,
    };
    expect(hasWavelengthStrip(null)).toBe(false);
    expect(hasWavelengthStrip({ ...base, wavelengthConnected: false })).toBe(false);
    expect(hasWavelengthStrip(base)).toBe(false);
    expect(hasWavelengthStrip({ ...base, activeRepos: ["acme/widgets"] })).toBe(true);
  });
});

describe("formatFollowers", () => {
  it("abbreviates large counts", () => {
    expect(formatFollowers(12)).toBe("12");
    expect(formatFollowers(1200)).toBe("1.2k");
    expect(formatFollowers(2000)).toBe("2k");
    expect(formatFollowers(3_400_000)).toBe("3.4M");
  });
});

describe("replyLinks", () => {
  it("keeps the newest label and the exact comment link", () => {
    const url = "https://github.com/org/project/pull/7#discussion_r123";
    expect(
      replyLinks([
        { summary: "org/project", url },
        { summary: "older", url },
      ]),
    ).toEqual([{ label: "org/project #7", href: url }]);
  });
  it("hides missing and unsafe destinations", () => {
    expect(replyLinks(undefined)).toEqual([]);
    expect(
      replyLinks(
        [
          undefined,
          "javascript:alert(1)",
          "mailto:someone@example.org",
          "http://example.org",
          "https://someone@example.org",
        ].map((url) => ({ summary: "test", ...(url ? { url } : {}) })),
      ),
    ).toEqual([]);
  });
});

describe("draftHref", () => {
  it("uses the edited text and preserves the address and subject", () => {
    expect(draftHref("mailto:a+b@example.org?subject=Hi&body=old", "new & edited")).toBe(
      "mailto:a+b@example.org?subject=Hi&body=new%20%26%20edited",
    );
    expect(draftHref("beeper://compose?handle=octo&text=old", "edited", true)).toBe(
      "beeper://compose?handle=octo&text=edited",
    );
  });
  it("recognizes Wavelength chat and X compose without sharing edits with arbitrary sites", () => {
    expect(draftHref("beeper://chat?recipient=octo&draft=old", "new", true)).toBe(
      "beeper://chat?recipient=octo&draft=new",
    );
    expect(draftHref("https://x.com/messages/compose?recipient_id=7&text=old", "new")).toBe(
      "https://x.com/messages/compose?recipient_id=7&text=new",
    );
    expect(draftHref("https://example.org/?text=old", "private")).toBe(
      "https://example.org/?text=old",
    );
  });
  it("keeps plain profiles free of draft text and rejects other actions", () => {
    expect(draftHref("https://github.com/octo", "private")).toBe("https://github.com/octo");
    expect(draftHref("beeper://send?text=old", "edited", true)).toBeNull();
    expect(draftHref("javascript:alert(1)", "edited")).toBeNull();
  });
});

describe("Wavelength feeds", () => {
  it("distinguishes offline, no results and a failed feed without hiding the working lists", () => {
    const data = { owed: [], pulse: null, radar: [] };
    const query = { data, error: null };
    expect(wavelengthView(query, "pulse")).toMatchObject({
      status: "Some feeds unavailable",
      message: "Couldn’t load Pulse. Refresh to try again.",
      rows: null,
    });
    expect(wavelengthView(query, "owed").rows).toEqual([]);
    expect(
      wavelengthView({ data: { owed: null, pulse: null, radar: null }, error: null }, "owed")
        .message,
    ).toContain("wavelength serve");
    expect(wavelengthView({ data, error: "Access denied" }, "owed")).toMatchObject({
      status: "Access denied",
      rows: null,
    });
    expect(wavelengthView({ data: null, error: null }, "radar").status).toBe("Connecting…");
  });

  it("keeps the newest thread once and displays an unsafe link as plain text", () => {
    const latest = {
      who: "bob",
      repo: "org/widgets",
      threadUrl: "https://github.com/org/widgets/pull/7",
    };
    const view = wavelengthView(
      {
        data: {
          owed: [
            latest,
            { ...latest, who: "earlier" },
            { ...latest, threadUrl: "https://a:b@example.org" },
          ],
          pulse: [],
          radar: [],
        },
        error: null,
      },
      "owed",
    );
    expect(view.rows).toHaveLength(2);
    expect(view.rows?.[0]).toMatchObject({
      title: "org/widgets #7",
      description: "Reply to bob",
      href: latest.threadUrl,
    });
    expect(view.rows?.[1]?.href).toBeUndefined();
  });

  it("preserves zero limits, removes duplicate rules and labels restrictions", () => {
    expect(
      playbookContent({
        repo: "org/widgets",
        defaultBranch: "dev",
        maxOpenPrs: 0,
        rules: ["Test", "Test"],
        bans: ["generated code"],
        reviewers: ["@alice", "bob"],
        updatedAt: "2026-02-12T01:45:00Z",
      }),
    ).toEqual({
      summary: "Base dev · Open PR limit 0",
      lines: ["Test", "Avoid generated code", "Reviewers · @alice, @bob", "Updated 2026-02-12"],
    });
  });
});
