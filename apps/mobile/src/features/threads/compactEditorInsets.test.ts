import { describe, expect, it } from "vite-plus/test";

import { PRE_LAYOUT_PARK, compactEditorFrame, compactEditorInsets } from "./compactEditorInsets";

describe("compact editor insets", () => {
  it("keeps the measured slot position in left-to-right layouts", () => {
    expect(compactEditorInsets({ slotX: 48, slotWidth: 200, rowWidth: 360, isRTL: false })).toEqual(
      { left: 52, right: 116 },
    );
  });

  it("swaps the insets in right-to-left layouts so the editor stays over its slot", () => {
    expect(compactEditorInsets({ slotX: 112, slotWidth: 200, rowWidth: 360, isRTL: true })).toEqual(
      { left: 52, right: 116 },
    );
  });
});

describe("compactEditorFrame", () => {
  const base = {
    slotX: 48,
    slotWidth: 200,
    rowWidth: 340,
    isRTL: false,
    isExpanded: false,
    progress: 0,
    compactBottom: 4,
    expandedInset: 14,
  };

  it("parks the editor off the row until the slot and row have both laid out", () => {
    for (const unmeasured of [
      { slotWidth: 0, rowWidth: 0 },
      { slotWidth: 200, rowWidth: 0 },
      { slotWidth: 0, rowWidth: 340 },
    ]) {
      const frame = compactEditorFrame({ ...base, ...unmeasured });
      expect(frame.opacity).toBe(0);
      expect(frame.left).toBe(-PRE_LAYOUT_PARK);
      expect(frame.right).toBe(PRE_LAYOUT_PARK);
    }
  });

  it("sits in the compact slot once measured, clear of the + button", () => {
    const frame = compactEditorFrame(base);
    expect(frame).toEqual({ opacity: 1, top: 4, left: 52, right: 96 });
    expect(frame.left).toBeGreaterThanOrEqual(base.slotX);
  });

  it("an expanded draft shows before any layout", () => {
    const frame = compactEditorFrame({
      ...base,
      slotWidth: 0,
      rowWidth: 0,
      isExpanded: true,
      progress: 1,
    });
    expect(frame).toEqual({ opacity: 1, top: 0, left: 14, right: 14 });
  });
});
