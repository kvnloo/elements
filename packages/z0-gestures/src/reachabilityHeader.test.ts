import { describe, expect, it } from "vite-plus/test";

import {
  REACH_COLLAPSE_SCROLL_DP,
  REACH_EXPAND_DP,
  REACH_REFRESH_DP,
  beginReachPull,
  endReachPull,
  resolveReachScroll,
  updateReachPull,
  type ReachStage,
} from "./reachabilityHeader.ts";

/** Drives one pan through a list of (dy, scrollY) frames and releases at the last one. */
function pull(
  stage: ReachStage,
  frames: ReadonlyArray<readonly [dy: number, scrollY: number]>,
  velocityY = 0,
) {
  let session = beginReachPull({ scrollY: frames[0]?.[1] ?? 0, stage });
  let crossings = 0;
  let progress = stage === "expanded" ? 1 : 0;
  for (const [dy, scrollY] of frames) {
    const frame = updateReachPull(session, { dy, scrollY });
    session = frame.session;
    progress = frame.progress;
    if (frame.crossedRefresh) crossings += 1;
  }
  const last = frames.at(-1) ?? [0, 0];
  return { ...endReachPull(session, { dy: last[0], velocityY }), crossings, progress };
}

describe("reachability header stage 1", () => {
  it("expands at the top on Android, where scrollY stays 0 under a positive pull", () => {
    const result = pull("compact", [
      [0, 0],
      [20, 0],
      [REACH_EXPAND_DP + 2, 0],
    ]);
    expect(result).toMatchObject({ stage: "expanded", refresh: false, changed: true });
  });

  it("expands on iOS, where the offset goes negative under the pull", () => {
    expect(pull("compact", [[60, -60]]).stage).toBe("expanded");
  });

  it("tracks progress 0 -> 1 and stays compact below 40%", () => {
    const short = pull("compact", [[REACH_EXPAND_DP - 8, 0]]);
    expect(short.stage).toBe("compact");
    expect(short.progress).toBeGreaterThan(0);
    expect(short.progress).toBeLessThan(0.4);
    expect(pull("compact", [[400, 0]]).progress).toBe(1);
  });

  it("snaps open on a downward fling past the minimum distance", () => {
    expect(pull("compact", [[24, 0]], 1400).stage).toBe("expanded");
    expect(pull("compact", [[6, 0]], 1400).stage).toBe("compact");
  });

  it("never triggers mid-scroll", () => {
    const result = pull("compact", [
      [0, 240],
      [80, 160],
      [200, 40],
    ]);
    expect(result).toMatchObject({ stage: "compact", refresh: false, changed: false });
    expect(result.progress).toBe(0);
  });

  it("arms late when the list reaches the top mid-gesture and measures from there", () => {
    const short = pull("compact", [
      [0, 120],
      [120, 0],
      [140, 0],
    ]);
    expect(short.stage).toBe("compact");
    const long = pull("compact", [
      [0, 120],
      [120, 0],
      [120 + REACH_EXPAND_DP + 1, 0],
    ]);
    expect(long.stage).toBe("expanded");
  });
});

describe("reachability header collapse", () => {
  it("collapses on a drag up while expanded", () => {
    expect(pull("expanded", [[-30, 0]])).toMatchObject({ stage: "compact", changed: true });
    expect(pull("expanded", [[-10, 0]]).stage).toBe("expanded");
  });

  it("collapses on an upward fling", () => {
    expect(pull("expanded", [[-18, 0]], -1400).stage).toBe("compact");
  });

  it("collapses when the list scrolls away from the top", () => {
    expect(resolveReachScroll({ offsetY: REACH_COLLAPSE_SCROLL_DP + 1, stage: "expanded" })).toBe(
      "compact",
    );
    expect(resolveReachScroll({ offsetY: 10, stage: "expanded" })).toBe("expanded");
    expect(resolveReachScroll({ offsetY: 400, stage: "compact" })).toBe("compact");
  });
});

describe("reachability header stage 2", () => {
  it("refreshes only when already expanded and pulled past the threshold", () => {
    const result = pull("expanded", [
      [20, 0],
      [REACH_REFRESH_DP + 4, 0],
    ]);
    expect(result).toMatchObject({ stage: "expanded", refresh: true, crossings: 1 });
  });

  it("does not refresh from compact, even on a long pull", () => {
    const result = pull("compact", [[REACH_REFRESH_DP * 3, 0]]);
    expect(result).toMatchObject({ stage: "expanded", refresh: false });
  });

  it("does not refresh below the threshold or after pulling back under it", () => {
    expect(pull("expanded", [[REACH_REFRESH_DP - 4, 0]]).refresh).toBe(false);
    expect(
      pull("expanded", [
        [REACH_REFRESH_DP + 10, 0],
        [REACH_REFRESH_DP - 20, 0],
      ]).refresh,
    ).toBe(false);
  });

  it("does not refresh mid-scroll", () => {
    expect(
      pull("expanded", [
        [0, 300],
        [REACH_REFRESH_DP + 40, 300],
      ]).refresh,
    ).toBe(false);
  });

  it("ticks once per crossing", () => {
    const result = pull("expanded", [
      [REACH_REFRESH_DP + 1, 0],
      [REACH_REFRESH_DP + 30, 0],
      [REACH_REFRESH_DP - 10, 0],
      [REACH_REFRESH_DP + 5, 0],
    ]);
    expect(result.crossings).toBe(2);
    expect(result.refresh).toBe(true);
  });
});
