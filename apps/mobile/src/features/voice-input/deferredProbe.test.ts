import { describe, expect, it, vi } from "vite-plus/test";

import { createDeferredProbe, scheduleAfterFirstPaint } from "./deferredProbe";

describe("createDeferredProbe", () => {
  it("does not run the probe until the post-first-paint callback fires", async () => {
    const probe = vi.fn(async () => "ok");
    let fire: () => void = () => {};
    const d = createDeferredProbe(probe, (run) => (fire = run));
    const result = d.deferred();
    expect(probe).not.toHaveBeenCalled();
    expect(d.hasStarted()).toBe(false);
    fire();
    await expect(result).resolves.toBe("ok");
    expect(probe).toHaveBeenCalledTimes(1);
    expect(d.hasStarted()).toBe(true);
  });

  it("now() starts immediately and the later scheduled callback does not rerun it", async () => {
    const probe = vi.fn(async () => 1);
    let fire: () => void = () => {};
    const d = createDeferredProbe(probe, (run) => (fire = run));
    const deferred = d.deferred();
    const urgent = d.now();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(await urgent).toBe(1);
    expect(await deferred).toBe(1);
    fire();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("now() without a prior deferred() still runs exactly once", async () => {
    const probe = vi.fn(async () => "x");
    const d = createDeferredProbe(probe, () => {});
    await d.now();
    await d.now();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("propagates probe rejection to waiters", async () => {
    const d = createDeferredProbe(
      async () => {
        throw new Error("boom");
      },
      (run) => run(),
    );
    await expect(d.deferred()).rejects.toThrow("boom");
  });

  it("runs the probe once even when scheduled repeatedly", async () => {
    const probe = vi.fn(async () => 1);
    const fires: Array<() => void> = [];
    const d = createDeferredProbe(probe, (run) => fires.push(run));
    d.deferred();
    d.deferred();
    for (const f of fires) f();
    await d.now();
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe("scheduleAfterFirstPaint", () => {
  it("runs after frames and the settle delay", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    scheduleAfterFirstPaint(run, 100);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
