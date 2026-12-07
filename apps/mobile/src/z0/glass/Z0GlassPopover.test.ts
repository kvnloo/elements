import { describe, expect, it } from "vite-plus/test";

import { placePopover } from "./popoverPlacement";

describe("placePopover", () => {
  const window = { width: 412, height: 915 };

  it("opens above a lower-half trigger and clamps inside horizontal margins", () => {
    const placed = placePopover({ x: 320, y: 760, width: 64, height: 44 }, window, 4, {
      thumbSide: "right",
    });
    expect(placed.above).toBe(true);
    expect(placed.top).toBeLessThan(760);
    expect(placed.left + placed.width).toBeLessThanOrEqual(window.width - 12);
    expect(placed.left).toBeGreaterThanOrEqual(12);
  });

  it("anchors left edge toward the left thumb when thumbSide is left", () => {
    const anchor = { x: 160, y: 760, width: 64, height: 44 };
    const leftPlaced = placePopover(anchor, window, 4, { thumbSide: "left" });
    const rightPlaced = placePopover(anchor, window, 4, { thumbSide: "right" });
    expect(leftPlaced.left).toBe(160);
    expect(rightPlaced.left).toBe(160 + 64 - 188);
  });

  it("caps popover height and keeps top inside screen for long menus", () => {
    const placed = placePopover({ x: 20, y: 820, width: 80, height: 44 }, window, 20, {
      width: 228,
      thumbSide: "left",
    });
    expect(placed.width).toBe(228);
    expect(placed.top).toBeGreaterThanOrEqual(12);
    expect(placed.top + placed.height).toBeLessThanOrEqual(window.height - 12);
  });
});
