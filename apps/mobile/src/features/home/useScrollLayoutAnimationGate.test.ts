import * as NodeFS from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  SCROLL_LAYOUT_IDLE_MS,
  SCROLL_LAYOUT_STALE_MS,
  createScrollLayoutAnimationGate,
} from "./useScrollLayoutAnimationGate";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const onChange = vi.fn<(isScrolling: boolean) => void>();
  return { onChange, gate: createScrollLayoutAnimationGate({ onChange }) };
}

describe("createScrollLayoutAnimationGate", () => {
  it("notifies only on the false->true edge, however many begin events arrive", () => {
    const { gate, onChange } = setup();
    for (let i = 0; i < 50; i++) gate.begin();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(gate.isScrolling()).toBe(true);
  });

  it("goes idle 150ms after the scroll ends, with one true->false edge", () => {
    const { gate, onChange } = setup();
    gate.begin();
    gate.end();
    vi.advanceTimersByTime(SCROLL_LAYOUT_IDLE_MS - 1);
    expect(gate.isScrolling()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(gate.isScrolling()).toBe(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it("a drag end followed by momentum begin keeps scrolling and cancels the pending timer", () => {
    const { gate, onChange } = setup();
    gate.begin();
    gate.end();
    vi.advanceTimersByTime(100);
    gate.begin();
    // The 150ms idle timer is gone; only the stale-end guard is armed.
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(SCROLL_LAYOUT_IDLE_MS);
    expect(onChange.mock.calls).toEqual([[true]]);
    gate.end();
    vi.advanceTimersByTime(SCROLL_LAYOUT_IDLE_MS);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it("repeated ends leave a single pending timer measured from the last end", () => {
    const { gate, onChange } = setup();
    gate.begin();
    gate.end();
    vi.advanceTimersByTime(100);
    gate.end();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(100);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(50);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("ignores an end that was never preceded by a begin", () => {
    const { gate, onChange } = setup();
    gate.end();
    expect(vi.getTimerCount()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("cancel (unmount) clears the pending timer and never notifies afterwards", () => {
    const { gate, onChange } = setup();
    gate.begin();
    gate.end();
    expect(vi.getTimerCount()).toBe(1);
    gate.cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(SCROLL_LAYOUT_IDLE_MS * 4);
    expect(onChange.mock.calls).toEqual([[true]]);
  });
});

describe("dropped scroll-end fallback", () => {
  it("returns to idle when no end event ever arrives and scroll events stop", () => {
    const { gate, onChange } = setup();
    gate.begin();
    vi.advanceTimersByTime(SCROLL_LAYOUT_STALE_MS - 1);
    expect(gate.isScrolling()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(gate.isScrolling()).toBe(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it("stays scrolling while scroll events keep arriving, then idles after they stop", () => {
    const { gate, onChange } = setup();
    gate.begin();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(100);
      gate.touch();
    }
    expect(gate.isScrolling()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SCROLL_LAYOUT_STALE_MS);
    expect(gate.isScrolling()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("touch alone never schedules a timer or notifies", () => {
    const { gate, onChange } = setup();
    gate.touch();
    expect(vi.getTimerCount()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("HomeScreen wiring", () => {
  it("keeps every swipe-gate handler: no bare scroll prop follows the wrapped spread", () => {
    const home = NodeFS.readFileSync(new URL("./HomeScreen.tsx", import.meta.url), "utf8");
    for (const bare of [
      "onScroll",
      "onScrollBeginDrag",
      "onScrollEndDrag",
      "onMomentumScrollBegin",
    ]) {
      expect(home).not.toMatch(new RegExp(`\\n\\s+${bare}=\\{`));
    }
  });

  const source = NodeFS.readFileSync(new URL("./HomeScreen.tsx", import.meta.url), "utf8");

  it("drops itemLayoutAnimation only while scrolling and keeps THREAD_LIST_ROW_LAYOUT when idle", () => {
    expect(source).toContain(
      "itemLayoutAnimation={isScrolling ? undefined : THREAD_LIST_ROW_LAYOUT}",
    );
    expect(source).not.toContain("itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}");
  });

  it("spreads the gate's wrapped handlers onto the list", () => {
    expect(source).toContain("useScrollLayoutAnimationGate(scrollGateHandlers)");
    expect(source).toContain("{...scrollLayoutGate.handlers}");
  });
});
