import { describe, expect, it } from "vite-plus/test";

import { burstLayout } from "./burstLayout";
import {
  cardToSparkItem,
  fetchRecentSparks,
  parseRecentSparks,
  postSparkInteraction,
} from "./zerSparks";

const pairing = { origin: "https://z0.example.ts.net", token: "tok_abcdefgh" };

const ready = {
  schema: "z0.sparks.recent.v1",
  state: "ready",
  hero: {
    id: "h1",
    hook: "That synth video",
    source: { kind: "youtube" },
    visual_cue: { glyph: "🎹", accent: "#d4a24c" },
  },
  cards: Array.from({ length: 10 }, (_, i) => ({
    id: `c${i}`,
    title: `Idea ${i}`,
    seed_prompt: `Make a short about idea ${i}`,
    source: { kind: "youtube", url: `https://youtu.be/x${i}` },
    visual_cue: { glyph: "✦" },
  })),
};

describe("parseRecentSparks", () => {
  it("renders a ready feed capped at 8 cards", () => {
    const feed = parseRecentSparks(ready);
    expect(feed.state).toBe("ready");
    expect(feed.hero?.glyph).toBe("🎹");
    expect(feed.cards).toHaveLength(8);
    expect(feed.cards[0]?.seedPrompt).toBe("Make a short about idea 0");
  });
  it("drops duplicate and invalid cards and unsafe urls", () => {
    const feed = parseRecentSparks({
      ...ready,
      cards: [
        {
          id: "a",
          title: "A",
          source: { kind: "web", url: "javascript:alert(1)" },
          thumbnail_url: "file:///x",
        },
        { id: "a", title: "dup" },
        { title: "no id" },
      ],
    });
    expect(feed.cards).toHaveLength(1);
    expect(feed.cards[0]?.url).toBeNull();
    expect(feed.cards[0]?.thumbnailUrl).toBeNull();
    expect(feed.cards[0]?.seedPrompt).toBe("A");
  });
  it("treats a hero with nothing to draw, or zero cards, as empty", () => {
    expect(parseRecentSparks({ ...ready, hero: { id: "h", hook: "x" } }).state).toBe("empty");
    expect(parseRecentSparks({ ...ready, cards: [] }).state).toBe("empty");
  });
  it("maps empty and unconnected, and anything else to unconnected", () => {
    expect(parseRecentSparks({ state: "empty", reason: "stale" }).state).toBe("empty");
    const unconnected = parseRecentSparks({
      state: "unconnected",
      setup: { hint: "Link YouTube" },
    });
    expect(unconnected.state).toBe("unconnected");
    expect(unconnected.setupHint).toBe("Link YouTube");
    expect(parseRecentSparks(null).state).toBe("unconnected");
    expect(parseRecentSparks("nope").state).toBe("unconnected");
  });
});

describe("network", () => {
  it("is unconnected without pairing, on http errors and on network failure", async () => {
    expect((await fetchRecentSparks(null)).state).toBe("unconnected");
    expect(
      (await fetchRecentSparks(pairing, async () => new Response("", { status: 401 }))).state,
    ).toBe("unconnected");
    expect(
      (
        await fetchRecentSparks(pairing, async () => {
          throw new Error("offline");
        })
      ).state,
    ).toBe("unconnected");
  });
  it("calls the broker with the device bearer", async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const feed = await fetchRecentSparks(pairing, async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify(ready), { status: 200 });
    });
    expect(feed.state).toBe("ready");
    expect(seen!.url).toBe("https://z0.example.ts.net/v1/sparks/recent?limit=8");
    expect((seen!.init!.headers as Record<string, string>).authorization).toBe(
      "Bearer tok_abcdefgh",
    );
  });
  it("posts interactions fire-and-forget with a unique event id and swallows failure", async () => {
    const bodies: Record<string, unknown>[] = [];
    const ok = await postSparkInteraction(
      pairing,
      { sparkId: "c2", event: "seed", position: 99, cardIds: ["c0", "c1", "c2"] },
      async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response('{"ok":true}', { status: 200 });
      },
    );
    await postSparkInteraction(pairing, { sparkId: "c2", event: "tap" }, async (_u, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    });
    expect(ok).toBe(true);
    expect(bodies[0]).toMatchObject({
      spark_id: "c2",
      event: "seed",
      position: 63,
      card_ids: ["c0", "c1", "c2"],
    });
    expect(bodies[0]!.event_id).not.toBe(bodies[1]!.event_id);
    expect(
      await postSparkInteraction(pairing, { sparkId: "x", event: "tap" }, async () => {
        throw new Error("x");
      }),
    ).toBe(false);
    expect(await postSparkInteraction(null, { sparkId: "x", event: "tap" })).toBe(false);
  });
});

describe("cardToSparkItem", () => {
  it("carries the seed prompt as the single starter", () => {
    const card = parseRecentSparks(ready).cards[1]!;
    const item = cardToSparkItem(card, "2026-12-08T22:00:00.000Z");
    expect(item.source).toBe("youtube");
    expect(item.promptSuggestions).toEqual(["Make a short about idea 1"]);
  });
});

describe("burstLayout", () => {
  it("is deterministic, fans 4..8 cards inside the viewport", () => {
    for (const count of [4, 6, 8]) {
      const slots = burstLayout({ count, width: 412, cardWidth: 128, cardHeight: 164 });
      expect(slots).toHaveLength(count);
      for (const slot of slots) {
        expect(Math.abs(slot.dx) + 64).toBeLessThanOrEqual(206);
        expect(slot.dy).toBeLessThanOrEqual(0);
      }
      expect(burstLayout({ count, width: 412, cardWidth: 128, cardHeight: 164 })).toEqual(slots);
    }
    expect(burstLayout({ count: 12, width: 412, cardWidth: 128, cardHeight: 164 })).toHaveLength(8);
  });
});
