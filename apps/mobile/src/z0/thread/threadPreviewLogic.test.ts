import { describe, expect, it } from "vite-plus/test";

import {
  extractPreviewMessages,
  FORCE_TOUCH_DELTA,
  FORCE_TOUCH_SLOP_PX,
  formatPreviewMarkdown,
  shouldTriggerForceTouch,
} from "./threadPreviewLogic";

describe("shouldTriggerForceTouch", () => {
  it("triggers when pressure rises above baseline by FORCE_TOUCH_DELTA within slop", () => {
    expect(
      shouldTriggerForceTouch({
        baselineForce: 0.25,
        currentForce: 0.25 + FORCE_TOUCH_DELTA,
        movedPx: 2,
      }),
    ).toBe(true);
  });

  it("ignores light touches below the delta or pressure floor", () => {
    expect(
      shouldTriggerForceTouch({
        baselineForce: 0.2,
        currentForce: 0.35,
        movedPx: 0,
      }),
    ).toBe(false);
    expect(
      shouldTriggerForceTouch({
        baselineForce: 0.1,
        currentForce: 0.4,
        movedPx: 0,
      }),
    ).toBe(false);
  });

  it("cancels trigger when the finger drags beyond slop (scroll or swipe)", () => {
    expect(
      shouldTriggerForceTouch({
        baselineForce: 0.2,
        currentForce: 0.9,
        movedPx: FORCE_TOUCH_SLOP_PX + 1,
      }),
    ).toBe(false);
  });

  it("handles missing or zero pressure sensors safely", () => {
    expect(
      shouldTriggerForceTouch({
        baselineForce: null,
        currentForce: undefined,
        movedPx: 0,
      }),
    ).toBe(false);
    expect(
      shouldTriggerForceTouch({
        baselineForce: 0,
        currentForce: 0,
        movedPx: 0,
      }),
    ).toBe(false);
    expect(
      shouldTriggerForceTouch({
        baselineForce: null,
        currentForce: 0.72,
        movedPx: 1,
      }),
    ).toBe(true);
  });
});

describe("extractPreviewMessages", () => {
  it("merges server messages and optimistic queued replies without duplicates", () => {
    const items = extractPreviewMessages({
      messages: [
        { id: "m1", role: "user", text: "  Ship W3.3  " },
        { id: "m2", role: "assistant", text: "   " },
        { id: "m3", role: "assistant", text: "On it!", streaming: true },
      ],
      queuedMessages: [
        { messageId: "m1", text: "Ship W3.3" },
        { messageId: "m4", text: "Also check S22+" },
      ],
    });

    expect(items).toEqual([
      { id: "m1", role: "user", text: "Ship W3.3" },
      { id: "m3", role: "assistant", text: "On it!", streaming: true },
      { id: "m4", role: "user", text: "Also check S22+", queued: true },
    ]);
  });

  it("falls back to shell latestMessageText before full projection hydrates", () => {
    const items = extractPreviewMessages({
      messages: [],
      queuedMessages: [],
      fallbackLatestMessageText: "All 4193 tests passed on staging.",
    });

    expect(items).toEqual([
      { id: "shell-preview", role: "assistant", text: "All 4193 tests passed on staging." },
    ]);
  });

  it("keeps only the most recent bounded window of messages", () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `msg ${i}`,
    }));
    const items = extractPreviewMessages({ messages, limit: 5 });
    expect(items.map((m) => m.id)).toEqual(["m15", "m16", "m17", "m18", "m19"]);
  });
});

describe("formatPreviewMarkdown", () => {
  it("strips ** markers into bold segments", () => {
    expect(formatPreviewMarkdown("**612 tests passed** on staging")).toEqual([
      {
        bullet: false,
        segments: [
          { text: "612 tests passed", bold: true },
          { text: " on staging", bold: false },
        ],
      },
    ]);
  });

  it("turns '- ' and '* ' lines into bullets without the marker", () => {
    const lines = formatPreviewMarkdown("Done:\n- typecheck clean\n* **fmt** clean");
    expect(lines.map((l) => l.bullet)).toEqual([false, true, true]);
    expect(lines[1]!.segments).toEqual([{ text: "typecheck clean", bold: false }]);
    expect(lines[2]!.segments).toEqual([
      { text: "fmt", bold: true },
      { text: " clean", bold: false },
    ]);
  });

  it("leaves unmatched markers, plain text and lone dashes untouched", () => {
    expect(formatPreviewMarkdown("2 ** 3 and **open")).toEqual([
      { bullet: false, segments: [{ text: "2 ** 3 and **open", bold: false }] },
    ]);
    expect(formatPreviewMarkdown("-5 degrees")[0]).toEqual({
      bullet: false,
      segments: [{ text: "-5 degrees", bold: false }],
    });
  });

  it("never emits raw ** or leading '- ' for the R50a bubble", () => {
    const out = formatPreviewMarkdown("**612 tests passed**\n- vitest\n- typecheck")
      .flatMap((l) => l.segments.map((s) => s.text))
      .join("|");
    expect(out).toBe("612 tests passed|vitest|typecheck");
  });
});
