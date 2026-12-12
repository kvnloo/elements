import { describe, expect, it } from "vite-plus/test";

import {
  createWallpaperEventController,
  createWallpaperPaletteTracker,
  type WallpaperPaletteRecord,
} from "./wallpaperPalette";

const peekJson = (seed: string, live = false) =>
  JSON.stringify({
    seed: seed.slice(1),
    primary: seed,
    source: "wallpaper_manager",
    isLiveWallpaper: live,
    wallpaperStatus: "ok",
    wallpaperRaw: [seed.slice(1)],
  });

function harness() {
  const tracker = createWallpaperPaletteTracker(0);
  const published: WallpaperPaletteRecord[] = [];
  const pending: Array<{ resolve: (v: string | null) => void; reject: (e: unknown) => void }> =
    [];
  const timers: Array<() => void> = [];
  let clock = 1_000;
  const controller = createWallpaperEventController({
    tracker,
    peek: () =>
      new Promise<string | null>((resolve, reject) => {
        pending.push({ resolve, reject });
      }),
    publish: (record) => published.push(record),
    now: () => clock,
    setTimer: (run) => {
      timers.push(run);
      return timers.length;
    },
    clearTimer: () => {
      timers.length = 0;
    },
    intervalMs: 30_000,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return {
    tracker,
    controller,
    published,
    pending,
    timers,
    flush,
    advance: (ms: number) => {
      clock += ms;
    },
    last: () => published.at(-1),
  };
}

describe("wallpaper event ordering (E-5)", () => {
  it("A→B: a late peek of wallpaper A never overwrites the event for wallpaper B", async () => {
    const h = harness();
    h.controller.peekNow(); // in flight, will return A
    h.controller.wallpaperEvent(peekJson("#e0b050")); // B arrives first
    h.pending[0]!.resolve(peekJson("#4799eb"));
    await h.flush();
    expect(h.last()?.rawSeed).toBe("#e0b050");
    expect(h.published).toHaveLength(1);
  });

  it("applies the event payload directly, without a native round-trip", () => {
    const h = harness();
    h.controller.wallpaperEvent(peekJson("#4799eb"));
    expect(h.pending).toHaveLength(0);
    expect(h.last()).toMatchObject({ source: "android-wallpaper", rawSeed: "#4799eb" });
  });

  it("only the newest of two overlapping peeks applies", async () => {
    const h = harness();
    h.controller.peekNow();
    h.advance(31_000);
    h.controller.poll();
    expect(h.pending).toHaveLength(2);
    h.pending[1]!.resolve(peekJson("#e0b050"));
    h.pending[0]!.resolve(peekJson("#4799eb"));
    await h.flush();
    expect(h.published.map((r) => r.rawSeed)).toEqual(["#e0b050"]);
  });

  it("a manual pick during a pending automatic peek survives the peek", async () => {
    const h = harness();
    h.controller.peekNow();
    h.controller.desktopEvent(
      JSON.stringify({ primary: "#00ff88", seed: "00ff88", source: "image_quantize" }),
    );
    h.pending[0]!.resolve(peekJson("#4799eb", true));
    await h.flush();
    expect(h.last()).toMatchObject({ source: "manual-image", rawSeed: "#00ff88" });
  });

  it("a null event after a valid one clears the Android seed and diagnostics", () => {
    const h = harness();
    h.controller.wallpaperEvent(peekJson("#4799eb", true));
    expect(h.last()?.stale).toBe(true);
    h.controller.wallpaperEvent(null);
    expect(h.last()).toMatchObject({ source: "fallback", rawSeed: null, stale: false });
    expect(h.last()?.provenance).toContain("live=unknown");
  });

  it("a null peek result keeps the current record", async () => {
    const h = harness();
    h.controller.wallpaperEvent(peekJson("#4799eb"));
    h.advance(31_000);
    h.controller.poll();
    h.pending[0]!.resolve(null);
    await h.flush();
    expect(h.published).toHaveLength(1);
  });

  it("a desktop-slot write during an automatic peek takes the Desktop intent", async () => {
    const h = harness();
    h.controller.peekNow();
    h.controller.desktopEvent(
      JSON.stringify({ primary: "#c8be72", seed: "c8be72", source: "wallpaper_manager" }),
    );
    h.pending[0]!.resolve(peekJson("#4799eb"));
    await h.flush();
    // The peek is still the freshest wallpaper sample; the slot write only sets intent.
    expect(h.last()).toMatchObject({ intent: "desktop", source: "android-wallpaper" });
  });

  it("swallows a rejected peek and keeps the last good record", async () => {
    const h = harness();
    h.controller.wallpaperEvent(peekJson("#4799eb"));
    h.advance(31_000);
    h.controller.poll();
    h.pending[0]!.reject(new Error("activity destroyed"));
    await h.flush();
    expect(h.last()?.rawSeed).toBe("#4799eb");
  });

  it("throttles polling to one read per interval with a single trailing read", async () => {
    const h = harness();
    h.controller.peekNow();
    h.controller.poll();
    h.controller.poll();
    expect(h.pending).toHaveLength(1);
    expect(h.timers).toHaveLength(1);
    h.advance(31_000);
    h.timers.shift()!();
    expect(h.pending).toHaveLength(2);
  });

  it("does nothing after dispose, including late peeks and trailing timers", async () => {
    const h = harness();
    h.controller.peekNow();
    h.controller.poll();
    h.controller.dispose();
    expect(h.timers).toHaveLength(0);
    h.pending[0]!.resolve(peekJson("#4799eb"));
    h.controller.wallpaperEvent(peekJson("#e0b050"));
    h.controller.desktopEvent(null);
    await h.flush();
    expect(h.published).toHaveLength(0);
  });
});
