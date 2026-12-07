import { describe, expect, it } from "vite-plus/test";

import { resolvePoolSegmentBadgeLayout } from "./usagePaceLayout";

describe("resolvePoolSegmentBadgeLayout", () => {
  it("stays centered when pace tick is far from center or null", () => {
    expect(resolvePoolSegmentBadgeLayout(null, 80)).toEqual({ align: "center", offsetPx: 0 });
    expect(resolvePoolSegmentBadgeLayout(10, 80)).toEqual({ align: "center", offsetPx: 0 });
    expect(resolvePoolSegmentBadgeLayout(90, 80)).toEqual({ align: "center", offsetPx: 0 });
  });

  it("shifts right when pace tick sits left of center near the badge", () => {
    const layout = resolvePoolSegmentBadgeLayout(44, 80);
    expect(layout.align).toBe("right");
    expect(layout.offsetPx).toBeGreaterThanOrEqual(4);
  });

  it("shifts left when pace tick sits right of center near the badge", () => {
    const layout = resolvePoolSegmentBadgeLayout(58, 80);
    expect(layout.align).toBe("left");
    expect(layout.offsetPx).toBeGreaterThanOrEqual(4);
  });

  it("keeps narrow segments centered cleanly", () => {
    expect(resolvePoolSegmentBadgeLayout(50, 28)).toEqual({ align: "center", offsetPx: 0 });
  });
});
