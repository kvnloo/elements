import { describe, expect, it } from "vite-plus/test";

import {
  attentionClaims,
  attentionProgress,
  commitAttention,
  nextAttentionArm,
} from "./attentionSwipe.ts";

describe("attention swipe", () => {
  it("arms approve on a mostly-rightward drag and holds it through the hysteresis band", () => {
    expect(nextAttentionArm("none", 60, 4, true, true)).toBe("none");
    expect(nextAttentionArm("none", 130, 10, true, true)).toBe("approve");
    expect(nextAttentionArm("approve", 100, 10, true, true)).toBe("approve");
    expect(nextAttentionArm("none", 100, 10, true, true)).toBe("none");
    expect(nextAttentionArm("approve", 80, 0, true, true)).toBe("none");
  });

  it("arms cast on a mostly-upward drag", () => {
    expect(nextAttentionArm("none", 5, -100, true, true)).toBe("cast");
    expect(nextAttentionArm("cast", 5, -80, true, true)).toBe("cast");
    expect(nextAttentionArm("none", 5, -80, true, true)).toBe("none");
  });

  it("rejects diagonals and disabled actions", () => {
    expect(nextAttentionArm("none", 130, -120, true, true)).toBe("none");
    expect(nextAttentionArm("none", 130, 0, false, true)).toBe("none");
    expect(nextAttentionArm("none", 0, -130, true, false)).toBe("none");
    expect(nextAttentionArm("none", -130, 0, true, true)).toBe("none");
    expect(nextAttentionArm("none", 0, 130, true, true)).toBe("none");
  });

  it("commits the armed action or a fast fling with real travel", () => {
    expect(commitAttention("approve", 0, 0, 0, 0, true, true)).toBe("approve");
    expect(commitAttention("none", 60, 5, 1200, 0, true, true)).toBe("approve");
    expect(commitAttention("none", 20, 0, 2000, 0, true, true)).toBe("none");
    expect(commitAttention("none", 3, -60, 0, -1500, true, true)).toBe("cast");
    expect(commitAttention("none", 60, 5, 1200, 0, false, true)).toBe("none");
    expect(commitAttention("none", 60, 5, 300, 0, true, true)).toBe("none");
  });

  it("leaves the back-gesture edge to the OS and reports progress", () => {
    expect(attentionClaims(10)).toBe(false);
    expect(attentionClaims(80)).toBe(true);
    expect(attentionProgress(60, -48)).toEqual({ approve: 0.5, cast: 0.5 });
    expect(attentionProgress(-20, 30)).toEqual({ approve: 0, cast: 0 });
  });
});
