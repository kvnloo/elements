import { describe, expect, it } from "vite-plus/test";

import {
  createSurfaceSync,
  SurfaceSyncError,
  toFocusTarget,
  type AttentionState,
} from "./surface-sync";

const PAIRING = { origin: "https://studio.tail.ts.net:8791", token: "device-token-fixture" };
const PR = "https://github.com/kvnloo/ripple/pull/26";

interface Sent {
  url: string;
  method: string;
  body?: unknown;
  auth?: string;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function manualTimers() {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    setTimer: (fn: () => void) => {
      timers.set(next, fn);
      return next++;
    },
    clearTimer: (h: unknown) => void timers.delete(h as number),
    runAll: () => {
      const fns = [...timers.values()];
      timers.clear();
      for (const fn of fns) fn();
    },
    get size() {
      return timers.size;
    },
  };
}

function recorder(reply: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const entry: Sent = {
      url,
      method: init?.method ?? "GET",
      auth: headers?.authorization,
      ...(init?.body ? { body: JSON.parse(init.body as string) } : {}),
    };
    sent.push(entry);
    return reply(entry);
  };
  return { sent, fetcher };
}

describe("surface-sync", () => {
  it("sanitizes focus targets to the canonical schema", () => {
    expect(toFocusTarget({ pr_url: PR, title: "  Desk \n v2 ", junk: 1 })).toEqual({
      pr_url: PR,
      repo: "kvnloo/ripple",
      title: "Desk v2",
    });
    expect(toFocusTarget({ thread_id: "919cb724-3d89", repo: "kvnloo/elements" })).toEqual({
      thread_id: "919cb724-3d89",
      repo: "kvnloo/elements",
    });
    for (const bad of [
      null,
      "x",
      {},
      { title: "only a title" },
      { thread_id: "../evil" },
      { thread_id: "draft:new" },
      { pr_url: "https://evil.example/pull/1" },
      { artifact_url: "javascript:alert(1)" },
    ])
      expect(toFocusTarget(bad)).toBeUndefined();
  });

  it("debounces and dedupes focus publishes with the device bearer", async () => {
    const timers = manualTimers();
    const { sent, fetcher } = recorder(() => json(200, { ok: true, version: 1, state: {} }));
    const sync = createSurfaceSync(PAIRING, { fetcher, ...timers });
    sync.publishFocus({ thread_id: "t-1" });
    sync.publishFocus({ thread_id: "t-2" });
    sync.publishFocus({ pr_url: PR, thread_id: "t-3" });
    expect(timers.size).toBe(1);
    await sync.flush();
    expect(sent).toEqual([
      {
        url: "https://studio.tail.ts.net:8791/v1/surface/focus",
        method: "POST",
        auth: "Bearer device-token-fixture",
        body: { surface: "elements", thread_id: "t-3", pr_url: PR, repo: "kvnloo/ripple" },
      },
    ]);
    sync.publishFocus({ pr_url: PR, thread_id: "t-3" });
    expect(timers.size).toBe(0);
    sync.publishFocus(undefined);
    await sync.flush();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain("?token");
  });

  it("castToRipple sends the current focus, or an explicit target, in one call", async () => {
    const { sent, fetcher } = recorder((s) =>
      json(200, {
        ok: true,
        from: "elements",
        state: { ...(s.body as { state: object }).state, surface: "ripple" },
      }),
    );
    const sync = createSurfaceSync(PAIRING, { fetcher, ...manualTimers() });
    await expect(sync.castToRipple()).rejects.toBeInstanceOf(SurfaceSyncError);
    expect(sent).toHaveLength(0);
    sync.publishFocus({ pr_url: PR });
    const state = await sync.castToRipple();
    expect(state.surface).toBe("ripple");
    expect(sent[0]).toMatchObject({
      url: `${PAIRING.origin}/v1/surface/cast`,
      method: "POST",
      body: { target: "ripple", state: { surface: "elements", pr_url: PR, repo: "kvnloo/ripple" } },
    });
    await sync.castToRipple({ board: "z0live" });
    expect(sent[1]?.body).toEqual({
      target: "ripple",
      state: { surface: "elements", board: "z0live" },
    });
  });

  it("pullToPhone casts Ripple's focus to elements and maps auth errors", async () => {
    let status = 200;
    const { sent, fetcher } = recorder(() =>
      status === 200
        ? json(200, { ok: true, state: { surface: "elements", pr_url: PR } })
        : json(status, { error: "x" }),
    );
    const sync = createSurfaceSync(PAIRING, { fetcher, ...manualTimers() });
    expect((await sync.pullToPhone()).pr_url).toBe(PR);
    expect(sent[0]?.body).toEqual({ target: "elements", from: "ripple" });
    status = 401;
    await expect(sync.pullToPhone()).rejects.toThrow("Pair again");
    status = 404;
    await expect(sync.pullToPhone()).rejects.toThrow("Nothing is focused");
  });

  // Live integration against a real z0live broker (set by z0live desktop/scripts/surface_sync_e2e.py).
  it.skipIf(!process.env.Z0LIVE_E2E_ORIGIN)(
    "live: publishes focus and casts it to Ripple",
    async () => {
      const sync = createSurfaceSync({
        origin: process.env.Z0LIVE_E2E_ORIGIN!,
        token: process.env.Z0LIVE_E2E_PHONE_TOKEN!,
      });
      sync.publishFocus({ pr_url: PR, thread_id: "t-live", title: "Desk v2" });
      await sync.flush();
      // Timing is measured by the harness (z0live receipt -> Ripple stage), not here.
      const state = await sync.castToRipple();
      expect(state).toMatchObject({ surface: "ripple", pr_url: PR, repo: "kvnloo/ripple" });
      sync.dispose();
    },
  );

  it("follow long-polls casts aimed at the phone and ignores the initial snapshot", async () => {
    const replies: Response[] = [
      json(200, { version: 4, focus: { surface: "elements", thread_id: "old" } }),
      json(200, {
        version: 6,
        events: [
          {
            id: 5,
            kind: "focus",
            target: "elements",
            state: { surface: "elements", thread_id: "mine" },
          },
          {
            id: 6,
            kind: "cast",
            target: "elements",
            from: "ripple",
            state: { surface: "elements", pr_url: PR },
          },
          { id: 7, kind: "cast", target: "ripple", state: { surface: "elements" } },
        ],
      }),
    ];
    let parkedSignal: AbortSignal | undefined;
    let markParked: () => void = () => {};
    const isParked = new Promise<void>((resolve) => {
      markParked = resolve;
    });
    const { sent, fetcher: record } = recorder(
      () => replies.shift() ?? new Promise<Response>(() => {}),
    );
    const fetcher = (url: string, init?: RequestInit) => {
      const reply = record(url, init);
      if (replies.length === 0 && sent.length === 3) {
        parkedSignal = init?.signal ?? undefined;
        markParked();
      }
      return reply;
    };
    const sync = createSurfaceSync(PAIRING, { fetcher, ...manualTimers() });
    const got: [AttentionState, string | undefined][] = [];
    const stop = sync.follow((state, from) => got.push([state, from]));
    await isParked;
    expect(sent.map((s) => s.url.replace(PAIRING.origin, ""))).toEqual([
      "/v1/surface/focus?surface=elements",
      "/v1/surface/focus?surface=elements&after=4&wait=25",
      "/v1/surface/focus?surface=elements&after=6&wait=25",
    ]);
    expect(got).toEqual([[{ surface: "elements", pr_url: PR }, "ripple"]]);
    expect(parkedSignal?.aborted).toBe(false);
    stop();
    expect(parkedSignal?.aborted).toBe(true);
    sync.dispose();
  });
});
