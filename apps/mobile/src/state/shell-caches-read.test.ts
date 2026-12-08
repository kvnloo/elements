import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { splashCanHide } from "../features/home/home-launch-splash";
import { allShellCachesRead } from "./shell-caches-read";

type Entry = EnvironmentCatalogState["entries"] extends ReadonlyMap<infer _K, infer V> ? V : never;

const id = (value: string) => value as EnvironmentId;
const entry = (enabled: boolean, unsupportedReason?: string) =>
  ({ enabled, unsupportedReason }) as Entry;
const catalog = (
  isReady: boolean,
  entries: ReadonlyArray<readonly [string, Entry]> = [],
): EnvironmentCatalogState => ({
  isReady,
  entries: new Map(entries.map(([key, value]) => [id(key), value])),
});

it("an empty catalog has no cache to wait for once it is loaded", () => {
  const cacheRead = vi.fn(() => false);
  expect(allShellCachesRead(catalog(true), cacheRead)).toBe(true);
  expect(cacheRead).not.toHaveBeenCalled();
});

it("an empty Home lets the splash hide before its limit", () => {
  expect(
    splashCanHide({
      preferencesReady: true,
      shellCachesRead: allShellCachesRead(catalog(true), () => false),
      homeRowsPending: false,
      waitEnded: false,
    }),
  ).toBe(true);
});

it("an unloaded catalog is not read", () => {
  expect(allShellCachesRead(catalog(false), () => true)).toBe(false);
});

it("disabled and unsupported environments are not waited for", () => {
  const entries = [
    ["a", entry(false)],
    ["b", entry(true, "too old")],
  ] as const;
  expect(allShellCachesRead(catalog(true, entries), () => false)).toBe(true);
});

it("waits for every enabled environment and reads all of them", () => {
  const entries = [
    ["a", entry(true)],
    ["b", entry(true)],
  ] as const;
  const cacheRead = vi.fn((environmentId: EnvironmentId) => environmentId === id("b"));
  expect(allShellCachesRead(catalog(true, entries), cacheRead)).toBe(false);
  expect(cacheRead).toHaveBeenCalledTimes(2);
  expect(allShellCachesRead(catalog(true, entries), () => true)).toBe(true);
});
