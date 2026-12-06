import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  RECEIPT_MS,
  pickSnoozePreset,
  rememberSnoozePreset,
  resetSwipeReceipts,
  showReceipt,
  subscribeForTest,
} from "./swipeReceipt";

const receipt = (text: string) => ({ text, undo: null, retimes: [] });

describe("swipe receipt", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    resetSwipeReceipts();
    vi.useRealTimers();
  });

  it("stays for five seconds, then closes", () => {
    const seen = subscribeForTest();
    showReceipt(receipt("Settled"));
    expect(seen.current()?.text).toBe("Settled");
    vi.advanceTimersByTime(RECEIPT_MS - 1);
    expect(seen.current()?.text).toBe("Settled");
    vi.advanceTimersByTime(1);
    expect(seen.current()).toBeNull();
    seen.stop();
  });

  it("a new swipe replaces the receipt and restarts the clock", () => {
    const seen = subscribeForTest();
    showReceipt(receipt("first"));
    vi.advanceTimersByTime(RECEIPT_MS - 100);
    showReceipt(receipt("second"));
    vi.advanceTimersByTime(RECEIPT_MS - 100);
    expect(seen.current()?.text).toBe("second");
    vi.advanceTimersByTime(100);
    expect(seen.current()).toBeNull();
    seen.stop();
  });

  it("commits the last picked snooze duration, else the first preset", () => {
    const presets = [{ id: "1h" }, { id: "tonight" }, { id: "tomorrow" }];
    expect(pickSnoozePreset(presets)?.id).toBe("1h");
    rememberSnoozePreset("tomorrow");
    expect(pickSnoozePreset(presets)?.id).toBe("tomorrow");
    expect(pickSnoozePreset([{ id: "1h" }])?.id).toBe("1h");
    expect(pickSnoozePreset([])).toBeUndefined();
  });
});
