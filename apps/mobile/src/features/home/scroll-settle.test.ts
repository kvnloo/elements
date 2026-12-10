import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createScrollSettle } from "./scroll-settle";

describe("createScrollSettle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("settles once, 200ms after a quick flick's last event", () => {
    const onSettle = vi.fn();
    const settle = createScrollSettle({ quietMs: 200 });
    settle.touch(onSettle);
    vi.advanceTimersByTime(199);
    expect(onSettle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it("allocates one timer per quiet window instead of one per scroll event", () => {
    const setTimer = vi.fn((fn: () => void, ms: number) => setTimeout(fn, ms));
    const clearTimer = vi.fn((h: unknown) => clearTimeout(h as never));
    const onSettle = vi.fn();
    const settle = createScrollSettle({ quietMs: 200, setTimer, clearTimer });
    // 40 events at 16ms (momentum), then quiet.
    for (let i = 0; i < 40; i += 1) {
      settle.touch(onSettle);
      vi.advanceTimersByTime(16);
    }
    expect(onSettle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(clearTimer).not.toHaveBeenCalled();
    // 640ms of events: initial arm + at most one re-arm per 200ms window (was 40 set + 39 clear).
    expect(setTimer.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("re-activates after a slow drag that pauses mid-scroll, and again on the next scroll", () => {
    const onSettle = vi.fn();
    const settle = createScrollSettle({ quietMs: 200 });
    settle.touch(onSettle);
    vi.advanceTimersByTime(100);
    settle.touch(onSettle); // slow drag keeps moving
    vi.advanceTimersByTime(199);
    expect(onSettle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSettle).toHaveBeenCalledTimes(1);
    settle.touch(onSettle); // the next gesture is not stuck behind a stale pending flag
    vi.advanceTimersByTime(200);
    expect(onSettle).toHaveBeenCalledTimes(2);
  });

  it("never settles after cancel (unmount) and clears the pending timer", () => {
    const onSettle = vi.fn();
    const settle = createScrollSettle({ quietMs: 200 });
    settle.touch(onSettle);
    settle.cancel();
    vi.advanceTimersByTime(1_000);
    expect(onSettle).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    settle.touch(onSettle); // usable again after cancel
    vi.advanceTimersByTime(200);
    expect(onSettle).toHaveBeenCalledTimes(1);
  });
});
