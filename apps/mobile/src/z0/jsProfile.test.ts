import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const requireOptionalNativeModule = vi.fn();
vi.mock("expo", () => ({
  requireOptionalNativeModule: (name: string) => requireOptionalNativeModule(name),
}));

type Globals = Record<string, unknown>;
const globals = globalThis as Globals;

async function load(flag: string | undefined) {
  vi.resetModules();
  if (flag === undefined) vi.stubEnv("EXPO_PUBLIC_Z0_JS_PROFILE", "");
  else vi.stubEnv("EXPO_PUBLIC_Z0_JS_PROFILE", flag);
  return import("./jsProfile");
}

function lines(log: ReturnType<typeof vi.spyOn>): Array<Record<string, unknown>> {
  return log.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter((line: string) => line.startsWith("Z0JSPROF "))
    .map((line: string) => JSON.parse(line.slice("Z0JSPROF ".length)) as Record<string, unknown>);
}

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  requireOptionalNativeModule.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const key of ["nativeTraceBeginSection", "nativeTraceEndSection", "HermesInternal"]) {
    delete globals[key];
  }
});

describe("flag off", () => {
  it.each([undefined, "0", "true"])(
    "is a pass-through with no logs, native lookups, trace calls or timers (flag=%s)",
    async (flag) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const begin = vi.fn();
      globals.nativeTraceBeginSection = begin;
      globals.nativeTraceEndSection = vi.fn();
      const mod = await load(flag);
      expect(mod.jsProfileEnabled()).toBe(false);
      expect(mod.jsProfile("x", () => 7)).toBe(7);
      const Row = (props: { readonly n: number }) => props.n;
      expect(mod.jsProfileRender("row.render", Row)).toBe(Row);
      mod.initJsProfile();
      mod.flushJsProfile();
      expect(begin).not.toHaveBeenCalled();
      expect(requireOptionalNativeModule).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("rethrows exactly what the wrapped function throws", async () => {
    const mod = await load(undefined);
    expect(() =>
      mod.jsProfile("boom", () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
  });
});

describe("flag on", () => {
  it("prefers Tier 1 nativeTraceBeginSection and reports it in the boot line", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const begin = vi.fn();
    const end = vi.fn();
    globals.nativeTraceBeginSection = begin;
    globals.nativeTraceEndSection = end;
    const z0 = { beginSection: vi.fn(), endSection: vi.fn() };
    requireOptionalNativeModule.mockReturnValue(z0);
    const mod = await load("1");
    expect(mod.jsProfile("home.scroll", () => "ok")).toBe("ok");
    expect(begin).toHaveBeenCalledWith(1 << 13, "home.scroll");
    expect(end).toHaveBeenCalledWith(1 << 13);
    expect(z0.beginSection).not.toHaveBeenCalled();
    expect(lines(log)[0]).toEqual({
      boot: true,
      nativeTrace: true,
      z0Trace: true,
      hermesProfiler: false,
    });
  });

  it("falls back to Tier 1b Z0Trace and truncates names to 127 chars", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const z0 = { beginSection: vi.fn(), endSection: vi.fn() };
    requireOptionalNativeModule.mockReturnValue(z0);
    const mod = await load("1");
    mod.jsProfile("n".repeat(200), () => 1);
    expect(requireOptionalNativeModule).toHaveBeenCalledWith("Z0Trace");
    expect(z0.beginSection).toHaveBeenCalledWith("n".repeat(127));
    expect(z0.endSection).toHaveBeenCalledTimes(1);
    expect(lines(log)[0]).toMatchObject({ boot: true, nativeTrace: false, z0Trace: true });
  });

  it("still aggregates when no trace backend exists, and logs the boot line once", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await load("1");
    mod.jsProfile("a", () => 1);
    mod.jsProfile("a", () => 2);
    const boots = lines(log).filter((line) => line.boot === true);
    expect(boots).toEqual([
      { boot: true, nativeTrace: false, z0Trace: false, hermesProfiler: false },
    ]);
  });

  it("reports the Hermes sampling profiler when both APIs exist", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    globals.HermesInternal = {
      enableSamplingProfiler: vi.fn(),
      dumpSampledTraceToFile: vi.fn(),
    };
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await load("1");
    mod.initJsProfile();
    expect(lines(log)[0]).toMatchObject({ hermesProfiler: true });
  });

  it("sums sub-millisecond calls into one summary line per flush window", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await load("1");
    for (const duration of [0.25, 0.5, 0.25]) {
      mod.jsProfile("home.keyExtractor", () => {
        clock += duration;
      });
    }
    mod.jsProfile("home.activateVisibleRows", () => {
      clock += 2;
    });
    expect(lines(log).filter((line) => line.summary === true)).toHaveLength(0);
    vi.advanceTimersByTime(mod.JS_PROFILE_FLUSH_MS);
    const summaries = lines(log).filter((line) => line.summary === true);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.sections).toEqual({
      "home.keyExtractor": { n: 3, ms: 1, max: 0.5 },
      "home.activateVisibleRows": { n: 1, ms: 2, max: 2 },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("logs a single call at or above the slow threshold on its own", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await load("1");
    mod.jsProfile("slow", () => {
      clock += mod.JS_PROFILE_SLOW_MS;
    });
    mod.jsProfile("fast", () => {
      clock += 0.1;
    });
    const named = lines(log).filter((line) => typeof line.name === "string");
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ name: "slow", ms: 4 });
  });

  it("closes the trace section and rethrows when the function throws", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const z0 = { beginSection: vi.fn(), endSection: vi.fn() };
    requireOptionalNativeModule.mockReturnValue(z0);
    const mod = await load("1");
    expect(() =>
      mod.jsProfile("boom", () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(z0.endSection).toHaveBeenCalledTimes(1);
  });

  it("survives a throwing trace backend", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    requireOptionalNativeModule.mockReturnValue({
      beginSection: () => {
        throw new Error("native");
      },
      endSection: () => {
        throw new Error("native");
      },
    });
    const mod = await load("1");
    expect(mod.jsProfile("x", () => 5)).toBe(5);
  });

  it("caps distinct sections at the table size", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    requireOptionalNativeModule.mockReturnValue(null);
    const mod = await load("1");
    for (let i = 0; i < mod.JS_PROFILE_MAX_SECTIONS + 10; i += 1) mod.jsProfile(`s${i}`, () => i);
    mod.flushJsProfile();
    const summary = lines(log).find((line) => line.summary === true);
    expect(Object.keys(summary?.sections as object)).toHaveLength(mod.JS_PROFILE_MAX_SECTIONS);
  });

  it("wraps a render body in a trace slice and a timing sample", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const z0 = { beginSection: vi.fn(), endSection: vi.fn() };
    requireOptionalNativeModule.mockReturnValue(z0);
    const mod = await load("1");
    const Row = mod.jsProfileRender("row.render", (props: { readonly n: number }) => {
      clock += 1.5;
      return props.n;
    });
    expect(Row({ n: 3 })).toBe(3);
    expect(Row({ n: 4 })).toBe(4);
    expect(z0.beginSection).toHaveBeenCalledTimes(2);
    expect(z0.beginSection).toHaveBeenCalledWith("row.render");
    expect(z0.endSection).toHaveBeenCalledTimes(2);
    mod.flushJsProfile();
    const summary = lines(log).find((line) => line.summary === true);
    expect(summary?.sections).toEqual({ "row.render": { n: 2, ms: 3, max: 1.5 } });
  });

  it("closes the render slice when the component throws", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const z0 = { beginSection: vi.fn(), endSection: vi.fn() };
    requireOptionalNativeModule.mockReturnValue(z0);
    const mod = await load("1");
    const Boom = mod.jsProfileRender("home.render", () => {
      throw new Error("boom");
    });
    expect(() => Boom({})).toThrow("boom");
    expect(z0.endSection).toHaveBeenCalledTimes(1);
  });
});
