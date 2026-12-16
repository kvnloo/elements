import { describe, expect, it, vi } from "vite-plus/test";

import { createLaunchSettled } from "./launchSettled";

describe("createLaunchSettled", () => {
  it("stays unsettled until the scheduled run fires", () => {
    let fire = () => {};
    const gate = createLaunchSettled((run) => {
      fire = run;
      return () => {};
    });
    expect(gate.isSettled()).toBe(false);
    gate.mark();
    expect(gate.isSettled()).toBe(false);
    fire();
    expect(gate.isSettled()).toBe(true);
  });

  it("schedules once however often the latch is marked", () => {
    const schedule = vi.fn(() => () => {});
    const gate = createLaunchSettled(schedule);
    gate.mark();
    gate.mark();
    expect(schedule).toHaveBeenCalledOnce();
  });

  it("notifies subscribers when it settles and not after they leave", () => {
    let fire = () => {};
    const gate = createLaunchSettled((run) => {
      fire = run;
      return () => {};
    });
    const kept = vi.fn();
    const dropped = vi.fn();
    gate.subscribe(kept);
    gate.subscribe(dropped)();
    gate.mark();
    fire();
    expect(kept).toHaveBeenCalledOnce();
    expect(dropped).not.toHaveBeenCalled();
  });
});
