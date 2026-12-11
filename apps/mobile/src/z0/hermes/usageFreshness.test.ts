import { stamp } from "@t3tools/z0-hermes/freshness";
import { describe, expect, it } from "vite-plus/test";

import { HERMES_POLL_MS, nextFailureCount, usageBanner } from "./usageFreshness";

const s = stamp({ n: 1 }, 1_000);

describe("usageBanner", () => {
  it("shows loading before the first attempt finishes", () => {
    expect(usageBanner({ usage: null, attempted: false, failures: 0, now: 0 })).toEqual({
      kind: "loading",
      text: "Loading usage…",
    });
  });

  it("cold launch with a failed first fetch is unreachable, not blank", () => {
    const b = usageBanner({ usage: null, attempted: true, failures: 1, now: 5_000 });
    expect(b.kind).toBe("unreachable");
    expect(b.text).toContain("not loaded");
  });

  it("cold launch that succeeded with no usage payload says not available", () => {
    expect(usageBanner({ usage: null, attempted: true, failures: 0, now: 0 }).text).toBe(
      "Usage not available yet",
    );
  });

  it("is silent inside 60s and flips to stale after", () => {
    expect(usageBanner({ usage: s, attempted: true, failures: 0, now: 61_000 })).toEqual({
      kind: "fresh",
      text: null,
    });
    const b = usageBanner({ usage: s, attempted: true, failures: 0, now: 61_001 });
    expect(b.kind).toBe("stale");
    expect(b.text).toBe("Usage stale · 60s ago");
  });

  it("a stale value with failed refreshes reports unreachable with its age", () => {
    const b = usageBanner({ usage: s, attempted: true, failures: 2, now: 121_000 });
    expect(b).toEqual({ kind: "unreachable", text: "Gateway unreachable · last usage 120s ago" });
  });

  it("a fresh value stays silent even after one failed poll", () => {
    expect(usageBanner({ usage: s, attempted: true, failures: 1, now: 31_000 }).kind).toBe("fresh");
  });
});

describe("nextFailureCount", () => {
  it("resets on an advanced stamp and counts a stalled one", () => {
    expect(nextFailureCount(3, [null, null, null, stamp({}, 9_000)], 9_000)).toBe(0);
    expect(nextFailureCount(0, [stamp({}, 1_000), null, null, stamp({}, 1_000)], 9_000)).toBe(1);
    expect(nextFailureCount(1, [null, null, null, null], 9_000)).toBe(2);
  });

  it("an empty usage payload on a reachable gateway is not an outage", () => {
    // roster answered at now, usage kept its (null) previous stamp
    expect(nextFailureCount(0, [stamp([], 9_000), null, null, null], 9_000)).toBe(0);
    const b = usageBanner({ usage: null, attempted: true, failures: 0, now: 9_000 });
    expect(b.kind).not.toBe("unreachable");
  });
});

describe("poll cadence", () => {
  it("polls fast enough that one missed poll stays inside the 60s budget", () => {
    // refetch threshold is 30s; worst-case age at a successful refetch = 30s + one poll tick
    expect(30_000 + HERMES_POLL_MS).toBeLessThanOrEqual(45_000);
    // one missed poll later the value is still fresh
    expect(30_000 + 2 * HERMES_POLL_MS).toBeLessThanOrEqual(60_000);
  });
});
