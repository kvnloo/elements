import { describe, expect, it } from "vite-plus/test";

import {
  computeRailBounds,
  computeTimelineBins,
  computeTimelinePillWidth,
  extractTimelineTurns,
  resolveActiveTurnForVisibleIndex,
  resolveTargetAtY,
  resolveTimelineRailEdge,
  shouldAutoHideTimelineCard,
  TIMELINE_CARD_IDLE_MS,
} from "./timelineRail.ts";

describe("timelineRail", () => {
  it("extracts prompt/reply pairs, states, PR URLs, and file paths", () => {
    const turns = extractTimelineTurns([
      { id: "m1", feedIndex: 0, role: "user", text: "Fix the Settings screen blur" },
      {
        id: "m2",
        feedIndex: 1,
        role: "assistant",
        text: "Updated apps/mobile/src/features/settings/components/SettingsScreen.tsx",
      },
      { id: "m3", feedIndex: 2, role: "user", text: "Check CI status" },
      {
        id: "m4",
        feedIndex: 3,
        role: "assistant",
        text: "PR opened at https://github.com/kvnloo/elements/pull/131",
        hasPendingApproval: true,
      },
      { id: "m5", feedIndex: 4, role: "user", text: "Run build" },
      { id: "m6", feedIndex: 5, role: "assistant", text: "Failed compilation", hasFailure: true },
    ]);

    expect(turns).toHaveLength(3);
    expect(turns[0]?.filePath).toContain("SettingsScreen.tsx");
    expect(turns[1]?.state).toBe("needs-you");
    expect(turns[1]?.prUrl).toBe("https://github.com/kvnloo/elements/pull/131");
    expect(turns[2]?.state).toBe("error");
    expect(turns[2]?.totalTurns).toBe(3);
  });

  it("folds dense turns with worst-state precedence: error > needs-you > live > done", () => {
    const turns = Array.from({ length: 30 }, (_, index) => ({
      id: `t${index}`,
      messageId: `t${index}`,
      feedIndex: index * 2,
      turnIndex: index,
      totalTurns: 30,
      promptPreview: `Turn ${index}`,
      replyPreview: "Done",
      state:
        index === 14
          ? ("error" as const)
          : index === 13
            ? ("needs-you" as const)
            : ("done" as const),
      wordCount: index === 5 ? 400 : 12,
    }));

    const bins = computeTimelineBins(turns, 120, 12);
    expect(bins.length).toBeLessThanOrEqual(10);
    expect(bins.some((bin) => bin.state === "error")).toBe(true);
    const errorBin = bins.find((bin) => bin.state === "error")!;
    expect(errorBin.primaryTurnIndex).toBe(14);
  });

  it("bounds pill widths logarithmically between 8 and 22dp", () => {
    expect(computeTimelinePillWidth(0)).toBe(8);
    expect(computeTimelinePillWidth(5000)).toBe(22);
    expect(computeTimelinePillWidth(40)).toBeGreaterThan(8);
  });

  it("maps Y position and visible index cleanly", () => {
    expect(resolveTargetAtY(-20, 200, 10)).toBe(0);
    expect(resolveTargetAtY(250, 200, 10)).toBe(9);
    expect(resolveTargetAtY(100, 200, 11)).toBe(5);

    const bounds = computeRailBounds(700, 80, 120);
    expect(bounds.height).toBeGreaterThan(80);
    expect(bounds.top).toBeGreaterThanOrEqual(80);

    expect(
      resolveActiveTurnForVisibleIndex([{ feedIndex: 0 }, { feedIndex: 4 }, { feedIndex: 9 }], 5),
    ).toBe(1);
  });
});

describe("resolveTimelineRailEdge", () => {
  it("keeps the quick-scroll rail on the right edge when right-handed", () => {
    const edge = resolveTimelineRailEdge("right");
    expect(edge.capsule).toEqual({ right: 12 });
    expect(edge.chip).toEqual({ right: 12 });
    expect(edge.card).toEqual({ right: 52 });
    expect(edge.pillAlign).toBe("flex-end");
  });

  it("mirrors rail, preview card, chip and hit slop to the left edge when left-handed", () => {
    const edge = resolveTimelineRailEdge("left");
    expect(edge.capsule).toEqual({ left: 12 });
    expect(edge.chip).toEqual({ left: 12 });
    expect(edge.card).toEqual({ left: 52 });
    expect(edge.pillAlign).toBe("flex-start");
    expect(edge.hitSlop).toEqual({ left: 10, right: 16 });
    expect("right" in edge.capsule).toBe(false);
  });
});

describe("shouldAutoHideTimelineCard", () => {
  it("hides after the idle window and never while pressing", () => {
    expect(
      shouldAutoHideTimelineCard({
        lastInteractionAtMs: 0,
        nowMs: TIMELINE_CARD_IDLE_MS,
        pressing: false,
      }),
    ).toBe(true);
    expect(
      shouldAutoHideTimelineCard({
        lastInteractionAtMs: 0,
        nowMs: TIMELINE_CARD_IDLE_MS - 1,
        pressing: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoHideTimelineCard({ lastInteractionAtMs: 0, nowMs: 99999, pressing: true }),
    ).toBe(false);
  });
});
