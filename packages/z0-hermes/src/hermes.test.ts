import { describe, expect, it } from "vite-plus/test";

import { avatarFor } from "./avatar.ts";
import { freshnessOf, needsRefetch, stamp } from "./freshness.ts";
import { createGatewayClient, GatewayError, parseGatewayLink, type FetchLike } from "./gateway.ts";
import { boardCard, kanbanActions, parseBoard } from "./kanban.ts";
import { hermesPaletteEntries } from "./palette.ts";
import { parseRoster } from "./roster.ts";
import { parseRoutines, routineActions } from "./routines.ts";
import { EMPTY_SNAPSHOT, refreshSnapshot } from "./snapshot.ts";

const TOKEN = "tok_abcdefgh12345678";

function fakeFetch(routes: Record<string, unknown | number>): { fn: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fn: FetchLike = async (url, init) => {
    const key = `${init?.method ?? "GET"} ${new URL(url).pathname}${new URL(url).search}`;
    calls.push(key);
    const hit = routes[key];
    if (hit === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (typeof hit === "number") return { ok: false, status: hit, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => hit };
  };
  return { fn, calls };
}

describe("parseGatewayLink", () => {
  it("accepts tailnet origins and rejects everything else", () => {
    const ok = parseGatewayLink(
      `z0hermes://connect?url=${encodeURIComponent("https://studio.taila30dc.ts.net:9119")}&token=${TOKEN}`,
    );
    expect(ok).toEqual({ origin: "https://studio.taila30dc.ts.net:9119", token: TOKEN });
    expect(parseGatewayLink(`http://100.117.226.39:9119/#token=${TOKEN}`)?.origin).toBe(
      "http://100.117.226.39:9119",
    );
    for (const bad of [
      `https://evil.example.com:9119/#token=${TOKEN}`,
      `http://studio.taila30dc.ts.net:9119/#token=${TOKEN}`,
      `http://192.168.1.4:9119/#token=${TOKEN}`,
      `https://u:p@studio.taila30dc.ts.net:9119/#token=${TOKEN}`,
      `https://studio.taila30dc.ts.net:9119/x#token=${TOKEN}`,
      `https://studio.taila30dc.ts.net:9119/#token=short`,
      "not a url",
    ])
      expect(parseGatewayLink(bad)).toBeNull();
  });
});

describe("gateway client", () => {
  const link = { origin: "https://studio.taila30dc.ts.net:9119", token: TOKEN };
  it("mints a single-use ticket into subprotocols, never the URL", async () => {
    const { fn, calls } = fakeFetch({
      "POST /api/auth/ws-ticket": { ticket: "T1", ttl_seconds: 30 },
    });
    const sock = await createGatewayClient(link, fn).mintSocket();
    expect(calls).toEqual(["POST /api/auth/ws-ticket"]);
    expect(sock.url).toBe("wss://studio.taila30dc.ts.net:9119/api/ws");
    expect(sock.url).not.toContain("T1");
    expect(sock.protocols).toEqual(["hermes-gateway-v1", "hermes-gateway-ticket.T1"]);
  });
  it("maps 401 to unauthorized and bad bodies to malformed", async () => {
    const c401 = createGatewayClient(link, fakeFetch({ "GET /api/profiles": 401 }).fn);
    await expect(c401.getJson("/api/profiles")).rejects.toMatchObject({ kind: "unauthorized" });
    const bad = createGatewayClient(link, fakeFetch({ "POST /api/auth/ws-ticket": {} }).fn);
    await expect(bad.mintSocket()).rejects.toBeInstanceOf(GatewayError);
  });
});

describe("freshness", () => {
  it("is fresh within 60s, stale after, never when absent", () => {
    const s = stamp(1, 1_000);
    expect(freshnessOf(s, 61_000)).toBe("fresh");
    expect(freshnessOf(s, 61_001)).toBe("stale");
    expect(freshnessOf(null, 0)).toBe("never");
    expect(needsRefetch(s, 31_000)).toBe(true);
    expect(needsRefetch(s, 30_999)).toBe(false);
  });
  it("a failing source keeps its old stamp and goes stale instead of blanking", async () => {
    const okRoutes = {
      "GET /api/profiles": { profiles: [{ name: "tek" }] },
      "GET /api/plugins/kanban/board": { columns: [] },
      "GET /api/cron/jobs?profile=all": [],
      "GET /api/analytics/usage?days=1": { totals: { total_input: 5, total_output: 7 } },
    };
    const link = { origin: "http://127.0.0.1:9119", token: TOKEN };
    const first = await refreshSnapshot(
      createGatewayClient(link, fakeFetch(okRoutes).fn),
      EMPTY_SNAPSHOT,
      1_000,
    );
    expect(first.usage?.value).toMatchObject({ inputTokens: 5, outputTokens: 7 });
    const broken = createGatewayClient(
      link,
      fakeFetch({ ...okRoutes, "GET /api/analytics/usage?days=1": 500 }).fn,
    );
    const second = await refreshSnapshot(broken, first, 100_000);
    expect(second.roster?.fetchedAt).toBe(100_000);
    expect(second.usage?.fetchedAt).toBe(1_000);
    expect(freshnessOf(second.usage, 100_000)).toBe("stale");
    expect(freshnessOf(second.roster, 100_000)).toBe("fresh");
  });
});

describe("avatar + roster", () => {
  it("is deterministic and distinct per name", () => {
    expect(avatarFor("Tek")).toEqual(avatarFor(" tek "));
    expect(avatarFor("tek").initials).toBe("TE");
    expect(avatarFor("poteto")).not.toEqual(avatarFor("neon"));
  });
  it("lists default first and keeps names equal to profile names", () => {
    const bots = parseRoster({
      profiles: [
        { name: "tek" },
        { name: "default", is_default: true, model: "m" },
        { nope: 1 },
        { name: "neon", display_name: "Neon" },
      ],
    });
    expect(bots.map((b) => b.name)).toEqual(["default", "neon", "tek"]);
    expect(bots[1]?.label).toBe("Neon");
  });
});

describe("kanban", () => {
  const board = parseBoard({
    columns: [
      {
        name: "todo",
        tasks: [{ id: "t_1", title: "A", status: "todo", assignee: "tek", priority: 1 }],
      },
      { name: "blocked", tasks: [{ id: "t_2", title: "B", assignee: null }] },
      { name: "done", tasks: [{ id: "t_3", title: "C" }] },
    ],
  });
  it("preserves ids and statuses and puts blocked first on the card", () => {
    expect(board.flatMap((c) => c.tasks.map((t) => [t.id, t.status]))).toEqual([
      ["t_1", "todo"],
      ["t_2", "blocked"],
      ["t_3", "done"],
    ]);
    const card = boardCard(board, "2026-12-05T00:00:00Z");
    expect(card?.kind === "list" && card.body.rows.map((r) => r.id)).toEqual(["t_2", "t_1"]);
  });
  it("sends actions to the plugin routes", async () => {
    const { fn, calls } = fakeFetch({
      "POST /api/plugins/kanban/tasks/t_1/comments": { ok: true },
      "PATCH /api/plugins/kanban/tasks/t_1": { ok: true },
    });
    const c = createGatewayClient({ origin: "http://127.0.0.1:9119", token: TOKEN }, fn);
    await kanbanActions.comment(c, "t_1", "hi");
    await kanbanActions.setStatus(c, "t_1", "ready");
    expect(calls).toEqual([
      "POST /api/plugins/kanban/tasks/t_1/comments",
      "PATCH /api/plugins/kanban/tasks/t_1",
    ]);
  });
});

describe("routines + palette", () => {
  const routines = parseRoutines([
    { id: "j1", name: "Digest", schedule_display: "every 1h", enabled: true, profile: "tek" },
    { id: "j2", schedule: { expr: "0 9 * * *" }, state: "paused" },
    { name: "no id" },
  ]);
  it("parses rows and paused state", () => {
    expect(routines.map((r) => [r.id, r.paused, r.schedule])).toEqual([
      ["j1", false, "every 1h"],
      ["j2", true, "0 9 * * *"],
    ]);
  });
  it("toggles through the verb matching state, scoped to the profile", async () => {
    const { fn, calls } = fakeFetch({
      "POST /api/cron/jobs/j1/pause?profile=tek": { ok: true },
      "POST /api/cron/jobs/j2/resume": { ok: true },
    });
    const c = createGatewayClient({ origin: "http://127.0.0.1:9119", token: TOKEN }, fn);
    for (const routine of routines) await routineActions.toggle(c, routine);
    expect(calls).toEqual([
      "POST /api/cron/jobs/j1/pause?profile=tek",
      "POST /api/cron/jobs/j2/resume",
    ]);
  });
  it("lists nothing for empty surfaces", () => {
    expect(hermesPaletteEntries(EMPTY_SNAPSHOT)).toEqual([]);
    const entries = hermesPaletteEntries({
      ...EMPTY_SNAPSHOT,
      routines: stamp(routines, 0),
      board: stamp(
        [
          {
            name: "blocked",
            tasks: [{ id: "t_9", title: "X", status: "blocked", assignee: null, priority: 0 }],
          },
        ],
        0,
      ),
    });
    expect(entries.map((e) => e.key)).toEqual([
      "hermes:board",
      "hermes:task:t_9",
      "hermes:routine:j1:toggle",
      "hermes:routine:j1:run",
      "hermes:routine:j2:toggle",
      "hermes:routine:j2:run",
    ]);
  });
});
