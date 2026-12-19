import { describe, expect, it } from "@effect/vitest";

import {
  makeWavelengthClient,
  mapWavelengthDraft,
  mapWavelengthWho,
  withWavelength,
} from "./wavelengthClient.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("mapWavelengthWho", () => {
  it("is null when the login is not found", () => {
    expect(mapWavelengthWho({ found: false })).toBeNull();
    expect(mapWavelengthWho("nope")).toBeNull();
  });

  it("maps identities, reciprocity, warm paths, repos and owed threads", () => {
    const mapped = mapWavelengthWho({
      found: true,
      entity: { id: "e1" },
      identities: [
        { platform: "twitter", handle: "@octo", url: "https://x.com/octo", proof: "bio link" },
        { platform: "email", handle: "octo@example.com" },
        { platform: "linkedin", url: "javascript:alert(1)" },
      ],
      reciprocity: { state: "cooldown_30d", detail: "messaged 5 days ago" },
      warm_paths: [
        { hops: 2, via: ["Sam"] },
        { hops: 3, via: ["Bob", "Dana"], summary: "me -> Bob -> Dana -> octo" },
        { path: ["me", "Ana", "octo"] },
        { hops: 0 },
      ],
      active_repos: ["acme/widgets", { full_name: "acme/gears" }],
      owed_threads: [
        { summary: "Review their PR", url: "https://github.com/acme/widgets/pull/1" },
        {
          repo: "acme/gears",
          thread_url: "https://github.com/acme/gears/pull/9",
          who: "octo",
          status: "open",
        },
        "Reply",
      ],
    });
    expect(mapped?.socialAccounts).toEqual([
      {
        provider: "x",
        displayName: "@octo",
        url: "https://x.com/octo",
        handle: "octo",
        source: "wavelength",
        proof: "bio link",
      },
      {
        provider: "email",
        displayName: "octo@example.com",
        url: "mailto:octo@example.com",
        handle: "octo@example.com",
        source: "wavelength",
      },
    ]);
    expect(mapped?.reciprocity).toEqual({ state: "COOLDOWN_30D", detail: "messaged 5 days ago" });
    expect(mapped?.warmPaths).toEqual([
      { hops: 2, via: "Sam" },
      { hops: 3, via: "Bob -> Dana", summary: "me -> Bob -> Dana -> octo" },
      { hops: 3, via: "Ana" },
    ]);
    expect(mapped?.activeRepos).toEqual(["acme/widgets", "acme/gears"]);
    expect(mapped?.owedThreads).toEqual([
      { summary: "Review their PR", url: "https://github.com/acme/widgets/pull/1" },
      { summary: "acme/gears (octo)", url: "https://github.com/acme/gears/pull/9" },
      { summary: "Reply" },
    ]);
  });

  it("omits empty sections", () => {
    const mapped = mapWavelengthWho({ found: true, identities: [], warm_paths: [] });
    expect(mapped).toEqual({ socialAccounts: [] });
  });
});

describe("mapWavelengthDraft", () => {
  it("re-checks links and accepts only beeper:// URIs", () => {
    const mapped = mapWavelengthDraft({
      platform: "x",
      recipient: "Octo",
      draft: "Hi",
      deep_link: "javascript:alert(1)",
      beeper_uri: "https://evil.example",
      reciprocity_warning: "Cooldown",
    });
    expect(mapped).toEqual({
      platform: "x",
      recipient: "Octo",
      draft: "Hi",
      deepLink: null,
      beeperUri: null,
      reciprocityWarning: "Cooldown",
    });
    expect(
      mapWavelengthDraft({
        platform: "email",
        recipient: "O",
        draft: "Hi",
        deep_link: "mailto:o@example.com?subject=a",
        beeper_uri: "beeper://compose?x=1",
      }),
    ).toMatchObject({
      deepLink: "mailto:o@example.com?subject=a",
      beeperUri: "beeper://compose?x=1",
    });
  });

  it("is null without a draft", () => {
    expect(mapWavelengthDraft({ recipient: "O" })).toBeNull();
  });
});

describe("makeWavelengthClient", () => {
  it("calls the v1 who endpoint for a GitHub login", async () => {
    const urls: string[] = [];
    const client = makeWavelengthClient({
      baseUrl: "http://127.0.0.1:9/",
      fetch: async (input) => {
        urls.push(String(input));
        return json({ found: true, identities: [] });
      },
    });
    await expect(client.who("octo")).resolves.toEqual({ socialAccounts: [] });
    expect(urls).toEqual(["http://127.0.0.1:9/api/v1/who/octo?platform=github"]);
  });

  it("fails open and skips the network for 30s after a connection error", async () => {
    let calls = 0;
    let clock = 1_000;
    const client = makeWavelengthClient({
      now: () => clock,
      fetch: async () => {
        calls += 1;
        throw new TypeError("fetch failed");
      },
    });
    await expect(client.who("octo")).resolves.toBeNull();
    await expect(client.who("octo")).resolves.toBeNull();
    await expect(client.draftDm({ login: "octo", platform: "x" })).resolves.toBeNull();
    expect(calls).toBe(1);
    clock += 30_001;
    await client.who("octo");
    expect(calls).toBe(2);
  });

  it("does not back off for a 404 and backs off for a 5xx", async () => {
    let calls = 0;
    let status = 404;
    const client = makeWavelengthClient({
      fetch: async () => {
        calls += 1;
        return json({}, status);
      },
    });
    await client.who("a");
    await client.who("a");
    expect(calls).toBe(2);
    status = 503;
    await client.who("a");
    await client.who("a");
    expect(calls).toBe(3);
  });

  it("posts Wavelength HTTP v1 snake_case payload to draft-dm", async () => {
    let seen: { url: string; method?: string | undefined; body?: unknown } | undefined;
    const client = makeWavelengthClient({
      fetch: async (input, init) => {
        seen = { url: String(input), method: init?.method, body: init?.body };
        return json({ platform: "x", recipient: "octo_x", draft: "Hi there" });
      },
    });
    const draft = await client.draftDm({
      login: "octo",
      platform: "x",
      repo: "acme/widgets",
      prNumber: 42,
      prTitle: "Fast path",
      note: "quick question",
    });
    expect(draft?.draft).toBe("Hi there");
    expect(seen?.url).toBe("http://127.0.0.1:7742/api/v1/draft-dm");
    expect(seen?.method).toBe("POST");
    expect(JSON.parse(String(seen?.body))).toEqual({
      handle: "octo",
      platform: "x",
      source_platform: "github",
      repo: "acme/widgets",
      pr_number: 42,
      pr_title: "Fast path",
      context: "quick question",
    });
  });
});

describe("withWavelength", () => {
  const base = {
    login: "octo",
    profile: null,
    socialAccounts: [
      {
        provider: "x" as const,
        displayName: "@octo",
        url: "https://x.com/octo",
        source: "github" as const,
      },
    ],
  };
  it("marks the card disconnected without enrichment", () => {
    expect(withWavelength(base, null)).toEqual({ ...base, wavelengthConnected: false });
  });
  it("merges only new accounts and keeps the optional strips", () => {
    const merged = withWavelength(base, {
      socialAccounts: [
        { provider: "x", displayName: "octo", url: "https://x.com/octo", source: "wavelength" },
        {
          provider: "bluesky",
          displayName: "octo",
          url: "https://bsky.app/profile/octo",
          source: "wavelength",
        },
      ],
      reciprocity: { state: "VALUE_SHIPPED" },
    });
    expect(merged.wavelengthConnected).toBe(true);
    expect(merged.socialAccounts.map((link) => link.provider)).toEqual(["x", "bluesky"]);
    expect(merged.reciprocity).toEqual({ state: "VALUE_SHIPPED" });
    expect(merged.warmPaths).toBeUndefined();
  });
});
