import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MEMPROBE_PERIOD_MS,
  MEMPROBE_PREFIX,
  MEMPROBE_SETTLE_MS,
  armMemProbePeriodic,
  armMemProbeSettle,
  emitMemProbe,
  memProbeEnabled,
  resetMemProbeSeq,
} from "./memProbe";

const original = process.env.EXPO_PUBLIC_Z0_MEMPROBE;
type WithHermes = { HermesInternal?: unknown };

beforeEach(() => {
  vi.useFakeTimers();
  resetMemProbeSeq();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (globalThis as WithHermes).HermesInternal;
  if (original === undefined) delete process.env.EXPO_PUBLIC_Z0_MEMPROBE;
  else process.env.EXPO_PUBLIC_Z0_MEMPROBE = original;
});

describe("memProbe disabled", () => {
  it.each([undefined, "0", "true"])("is a strict no-op when the env is %s", (value) => {
    if (value === undefined) delete process.env.EXPO_PUBLIC_Z0_MEMPROBE;
    else process.env.EXPO_PUBLIC_Z0_MEMPROBE = value;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const stats = vi.fn(() => ({}));
    (globalThis as WithHermes).HermesInternal = { getInstrumentedStats: stats };

    expect(memProbeEnabled()).toBe(false);
    expect(armMemProbeSettle()).toBeUndefined();
    expect(armMemProbePeriodic()).toBeUndefined();
    emitMemProbe("home-scroll-end");
    vi.advanceTimersByTime(MEMPROBE_SETTLE_MS * 2 + MEMPROBE_PERIOD_MS * 3);

    expect(vi.getTimerCount()).toBe(0);
    expect(stats).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe("memProbe enabled", () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_Z0_MEMPROBE = "1";
  });

  it("logs one Z0MEMPROBE JSON line per call with an incrementing seq", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    (globalThis as WithHermes).HermesInternal = {
      getInstrumentedStats: () => ({ js_heapSize: 1234 }),
      getRuntimeProperties: () => ({ Build: "Release" }),
    };

    emitMemProbe("a");
    emitMemProbe("b");

    expect(log).toHaveBeenCalledTimes(2);
    const first = log.mock.calls[0]?.[0] as string;
    expect(first.startsWith(MEMPROBE_PREFIX)).toBe(true);
    expect(JSON.parse(first.slice(MEMPROBE_PREFIX.length))).toEqual({
      seq: 1,
      label: "a",
      stats: { js_heapSize: 1234 },
      props: { Build: "Release" },
    });
    const second = String(log.mock.calls[1]?.[0] ?? "");
    expect(JSON.parse(second.slice(MEMPROBE_PREFIX.length)).seq).toBe(2);
  });

  it("omits stats and props when Hermes does not provide them or throws", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    emitMemProbe("no-hermes");
    (globalThis as WithHermes).HermesInternal = {
      getInstrumentedStats: () => {
        throw new Error("boom");
      },
    };
    emitMemProbe("throws");

    for (const call of log.mock.calls) {
      const body = JSON.parse((call[0] as string).slice(MEMPROBE_PREFIX.length));
      expect(body).not.toHaveProperty("stats");
      expect(body).not.toHaveProperty("props");
    }
    expect(log).toHaveBeenCalledTimes(2);
  });

  it("fires the settle sample once at +12s and can be cancelled", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const cancel = armMemProbeSettle();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(MEMPROBE_SETTLE_MS - 1);
    expect(log).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]?.[0] ?? "")).toContain('"label":"settle"');

    const cancelled = armMemProbeSettle();
    cancelled?.();
    cancel?.();
    vi.advanceTimersByTime(MEMPROBE_SETTLE_MS);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("ticks every 10s with js_vaSize and js_peakLiveAfterGC passed through, and stops on cleanup", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    (globalThis as WithHermes).HermesInternal = {
      getInstrumentedStats: () => ({ js_vaSize: 62_914_560, js_peakLiveAfterGC: 37_458_664 }),
    };
    const cleanup = armMemProbePeriodic();
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(MEMPROBE_PERIOD_MS - 1);
    expect(log).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    vi.advanceTimersByTime(MEMPROBE_PERIOD_MS * 2);
    expect(log).toHaveBeenCalledTimes(3);
    const body = JSON.parse(String(log.mock.calls[0]?.[0] ?? "").slice(MEMPROBE_PREFIX.length));
    expect(body).toEqual({
      seq: 1,
      label: "tick",
      stats: { js_vaSize: 62_914_560, js_peakLiveAfterGC: 37_458_664 },
    });

    cleanup?.();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(MEMPROBE_PERIOD_MS * 5);
    expect(log).toHaveBeenCalledTimes(3);
  });
});
