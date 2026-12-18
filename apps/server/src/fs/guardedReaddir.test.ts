// @effect-diagnostics nodeBuiltinImport:off - type-only import
import type * as NodeFS from "node:fs";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  guardedReaddirWithTypes,
  inFlightReaddirs,
  MAX_IN_FLIGHT_READDIRS,
  READDIR_DEADLINE_MS,
} from "./guardedReaddir.ts";

afterEach(() => {
  vi.useRealTimers();
});

// Runs first: the stuck test below leaves its slots occupied for the rest of the module.
it("queues healthy reads behind the cap and loses none", async () => {
  vi.useRealTimers();
  let active = 0;
  let peak = 0;
  const quick = async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return [] as NodeFS.Dirent[];
  };
  const results = await Promise.all(
    Array.from({ length: 16 }, (_, index) => guardedReaddirWithTypes(`/ok/${index}`, quick)),
  );
  expect(results).toHaveLength(16);
  expect(peak).toBeLessThanOrEqual(MAX_IN_FLIGHT_READDIRS);
});

// A stuck opendir (hung mount, TCC prompt in a headless daemon) never returns.
it("never lets stuck directory reads occupy more than the cap, so fs threads stay free", async () => {
  vi.useFakeTimers();
  let started = 0;
  const hang = () => {
    started++;
    return new Promise<NodeFS.Dirent[]>(() => {});
  };
  const attempts = Array.from({ length: 16 }, (_, index) =>
    guardedReaddirWithTypes(`/stuck/${index}`, hang).then(
      () => "ok",
      (error: Error) => error.name,
    ),
  );
  await vi.advanceTimersByTimeAsync(READDIR_DEADLINE_MS + 1);
  const outcomes = await Promise.all(attempts);
  expect(started).toBe(MAX_IN_FLIGHT_READDIRS);
  expect(inFlightReaddirs()).toBe(MAX_IN_FLIGHT_READDIRS);
  expect(outcomes).toEqual(Array.from({ length: 16 }, () => "ReaddirTimeoutError"));
});
