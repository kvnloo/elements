import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JS_PROFILE_PREFIX, jsProfile, jsProfileEnabled } from "./jsProfile";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>).nativeTraceBeginSection;
  delete (globalThis as Record<string, unknown>).nativeTraceEndSection;
});

describe("jsProfile", () => {
  it("is a pass-through with no logging, tracing or allocation when the flag is unset", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const begin = vi.fn();
    (globalThis as Record<string, unknown>).nativeTraceBeginSection = begin;
    expect(jsProfileEnabled()).toBe(false);
    expect(jsProfile("x", () => 7)).toBe(7);
    expect(begin).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("stays off for any value other than 1", () => {
    vi.stubEnv("EXPO_PUBLIC_Z0_JS_PROFILE", "true");
    expect(jsProfileEnabled()).toBe(false);
  });

  it("opens and closes an atrace section and logs a Z0JSPROF line when on", () => {
    vi.stubEnv("EXPO_PUBLIC_Z0_JS_PROFILE", "1");
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const begin = vi.fn();
    const end = vi.fn();
    (globalThis as Record<string, unknown>).nativeTraceBeginSection = begin;
    (globalThis as Record<string, unknown>).nativeTraceEndSection = end;
    const result = jsProfile("home.scroll", () => {
      vi.advanceTimersByTime(3);
      return "ok";
    });
    vi.useRealTimers();
    expect(result).toBe("ok");
    expect(begin).toHaveBeenCalledWith(1 << 13, "home.scroll");
    expect(end).toHaveBeenCalledWith(1 << 13);
    const line = String(log.mock.calls[0]?.[0]);
    expect(line.startsWith(JS_PROFILE_PREFIX)).toBe(true);
    expect(JSON.parse(line.slice(JS_PROFILE_PREFIX.length))).toMatchObject({
      name: "home.scroll",
      ms: 3,
      traced: true,
    });
  });

  it("rethrows and still closes the section", () => {
    vi.stubEnv("EXPO_PUBLIC_Z0_JS_PROFILE", "1");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const end = vi.fn();
    (globalThis as Record<string, unknown>).nativeTraceBeginSection = vi.fn();
    (globalThis as Record<string, unknown>).nativeTraceEndSection = end;
    expect(() =>
      jsProfile("boom", () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(end).toHaveBeenCalledTimes(1);
  });
});
