// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as HermesChatService from "./HermesChatService.ts";

const tempDirs: string[] = [];
const savedHome = process.env["HERMES_HOME"];

function seedProfile(
  dbPath: string,
  rows: ReadonlyArray<{ id: string; text: string; at: number }>,
) {
  NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
  const db = new NodeSqlite.DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, session_key TEXT, title TEXT,
      message_count INTEGER DEFAULT 0, started_at REAL, ended_at REAL, last_activity_at REAL,
      end_reason TEXT, parent_session_id TEXT, origin_json TEXT, user_name TEXT, chat_type TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT,
      content TEXT, tool_calls TEXT, tool_name TEXT, timestamp REAL,
      _compressed_summary INTEGER, active INTEGER DEFAULT 1);
  `);
  for (const row of rows) {
    db.prepare(
      "INSERT INTO sessions (id, source, message_count, started_at, last_activity_at) VALUES (?, 'tui', 1, ?, ?)",
    ).run(row.id, row.at, row.at);
    db.prepare(
      "INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', ?, ?)",
    ).run(row.id, row.text, row.at);
  }
  db.close();
}

afterEach(() => {
  if (savedHome === undefined) delete process.env["HERMES_HOME"];
  else process.env["HERMES_HOME"] = savedHome;
  for (const dir of tempDirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

type Service = HermesChatService.HermesChatService["Service"];

const call = <A>(use: (service: Service) => Effect.Effect<A>) =>
  Effect.runPromise(
    HermesChatService.HermesChatService.use(use).pipe(Effect.provide(HermesChatService.layer)),
  );

describe("HermesChatService", () => {
  it("lists two profiles separately, reads a transcript by profile key, and reports hermes-off", async () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hermes-chat-svc-"));
    tempDirs.push(home);
    process.env["HERMES_HOME"] = home;

    const empty = await call((svc) => svc.list({}));
    expect(empty.availability).toBe("hermes-off");

    const now = Date.now() / 1000;
    seedProfile(NodePath.join(home, "state.db"), [
      { id: "d1", text: "from default", at: now - 60 },
    ]);
    seedProfile(NodePath.join(home, "profiles", "tek", "state.db"), [
      { id: "t1", text: "from tek", at: now - 30 },
    ]);

    const list = await call((svc) => svc.list({}));
    expect(list.availability).toBe("ready");
    expect(list.profiles).toEqual(["default", "tek"]);
    expect(list.conversations.map((c) => [c.profile, c.latestMessagePreview])).toEqual([
      ["tek", "from tek"],
      ["default", "from default"],
    ]);

    const onlyTek = await call((svc) => svc.list({ profile: "tek" }));
    expect(onlyTek.conversations.map((c) => c.profile)).toEqual(["tek"]);

    const key = list.conversations.find((c) => c.profile === "tek")!.sessionKey;
    const transcript = await call((svc) => svc.transcript({ sessionKey: key }));
    expect(transcript.messages.map((m) => m.text)).toEqual(["from tek"]);
  });
});
