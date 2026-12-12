import { describe, expect, it, vi } from "vite-plus/test";

import { loadSparksFeed, resolveShowcaseSparks, showcaseSparksFeed } from "./showcaseSparks";
import { UNCONNECTED_FEED } from "./zerSparks";

describe("showcase Recent Sparks seed", () => {
  it("renders a populated feed with markdown/JSX stripped by the real pipeline", () => {
    const feed = resolveShowcaseSparks("1", false);
    expect(feed?.state).toBe("ready");
    expect(feed?.hero?.hook).toBe("Remote coding that feels local");
    const titles = feed?.cards.map((c) => c.title) ?? [];
    expect(titles).toEqual([
      "Ship the offline launch checklist",
      "Refactor useZerSparks into a smaller hook",
      "spacing on the Labs screen",
      "Plan the composer swipe undo pass",
    ]);
    for (const text of [...titles, ...(feed?.cards.map((c) => c.seedPrompt) ?? [])]) {
      expect(text).not.toMatch(/\*\*|`|<[A-Za-z]|^#/u);
    }
  });
  it("is deterministic", () => {
    expect(showcaseSparksFeed()).toEqual(showcaseSparksFeed());
  });
  it("loadSparksFeed seeds Home only for showcase + no pairing", async () => {
    const fetchFeed = vi.fn(async () => UNCONNECTED_FEED);
    const seeded = await loadSparksFeed(null, "1", fetchFeed);
    expect(seeded.state).toBe("ready");
    expect(fetchFeed).not.toHaveBeenCalled();
  });
  it("loadSparksFeed is the plain broker fetch in production and with a live pairing", async () => {
    const fetchFeed = vi.fn(async () => UNCONNECTED_FEED);
    const pairing = { origin: "https://z0.example.ts.net", token: "tok_abcdefgh" };
    expect(await loadSparksFeed(null, undefined, fetchFeed)).toBe(UNCONNECTED_FEED);
    expect(await loadSparksFeed(pairing, "1", fetchFeed)).toBe(UNCONNECTED_FEED);
    expect(await loadSparksFeed(pairing, undefined, fetchFeed)).toBe(UNCONNECTED_FEED);
    expect(fetchFeed).toHaveBeenCalledTimes(3);
  });
  it("does not apply outside showcase builds", () => {
    expect(resolveShowcaseSparks(undefined, false)).toBeNull();
    expect(resolveShowcaseSparks("0", false)).toBeNull();
    expect(resolveShowcaseSparks("", false)).toBeNull();
  });
  it("never overrides a live pairing, even in showcase", () => {
    expect(resolveShowcaseSparks("1", true)).toBeNull();
  });
});
