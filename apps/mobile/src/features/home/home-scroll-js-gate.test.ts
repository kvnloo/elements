import { describe, expect, it, vi } from "vite-plus/test";

import {
  REACH_SCROLL_BAND_DP,
  createReachScrollGate,
  createScrollOffsetBuffer,
} from "./home-scroll-js-gate";

describe("createReachScrollGate", () => {
  it("forwards every event inside the band so pull-down arming keeps reading the top", () => {
    const gate = createReachScrollGate();
    expect([0, 0, 4, 30, REACH_SCROLL_BAND_DP].map(gate)).toEqual([true, true, true, true, true]);
  });

  it("forwards exactly one event past the band, then none until the list returns", () => {
    const gate = createReachScrollGate();
    gate(10);
    expect(gate(200)).toBe(true);
    const far = Array.from({ length: 120 }, (_, i) => gate(300 + i * 8));
    expect(far.filter(Boolean)).toHaveLength(0);
    expect(gate(40)).toBe(true);
    expect(gate(500)).toBe(true);
    expect(gate(520)).toBe(false);
  });

  it("forwards the first event after a restored far offset", () => {
    const gate = createReachScrollGate();
    expect(gate(1800)).toBe(true);
    expect(gate(1810)).toBe(false);
  });
});

describe("createScrollOffsetBuffer", () => {
  it("records only the latest offset, once, on flush", () => {
    const buffer = createScrollOffsetBuffer();
    const record = vi.fn();
    for (let y = 0; y < 100; y += 1) buffer.set(y);
    expect(record).not.toHaveBeenCalled();
    buffer.flush(record);
    buffer.flush(record);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(99);
  });

  it("does nothing when no scroll happened", () => {
    const record = vi.fn();
    createScrollOffsetBuffer().flush(record);
    expect(record).not.toHaveBeenCalled();
  });
});
