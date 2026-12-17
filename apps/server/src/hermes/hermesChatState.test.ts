// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  cleanHermesGatewayUserText,
  decodeProfileSessionKey,
  discoverHermesProfileDbs,
  encodeProfileSessionKey,
  readHermesChatConversations,
  readHermesChatTranscript,
} from "./hermesChatState.ts";

const tempDirs: string[] = [];

function createTestHermesDb(dbPath: string): NodeSqlite.DatabaseSync {
  NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
  const db = new NodeSqlite.DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      source TEXT,
      session_key TEXT,
      title TEXT,
      message_count INTEGER DEFAULT 0,
      started_at REAL,
      ended_at REAL,
      last_activity_at REAL,
      end_reason TEXT,
      parent_session_id TEXT,
      origin_json TEXT,
      user_name TEXT,
      chat_type TEXT
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT,
      role TEXT,
      content TEXT,
      tool_calls TEXT,
      tool_name TEXT,
      timestamp REAL,
      _compressed_summary INTEGER,
      active INTEGER DEFAULT 1
    );
  `);
  return db;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("hermesChatState (multi-profile)", () => {
  it("encodes and decodes profile-namespaced session keys cleanly", () => {
    expect(encodeProfileSessionKey("default", "agent:main:telegram:1")).toBe(
      "agent:main:telegram:1",
    );
    expect(decodeProfileSessionKey("agent:main:telegram:1")).toEqual({
      profile: "default",
      rawKey: "agent:main:telegram:1",
    });
    expect(encodeProfileSessionKey("tek", "session:20261206_110834_25f096")).toBe(
      "profile:tek:session:20261206_110834_25f096",
    );
    expect(decodeProfileSessionKey("profile:tek:session:20261206_110834_25f096")).toEqual({
      profile: "tek",
      rawKey: "session:20261206_110834_25f096",
    });
  });

  it("strips gateway reply and backfill scaffolding cleanly", () => {
    const cleaned = cleanHermesGatewayUserText(
      '[Replying to: "old msg"]\n\nEarlier channel noise\n[New message]\nActual question?',
    );
    expect(cleaned).toEqual({ text: "Actual question?", replyTo: "old msg" });
  });

  it("discovers default and named profile stores and reads both keyed gateway and unkeyed GUI sessions", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hermes-chat-test-"));
    tempDirs.push(root);

    const now = 1_796_600_000;
    const defaultDb = createTestHermesDb(NodePath.join(root, "state.db"));
    defaultDb
      .prepare(
        `INSERT INTO sessions (id, source, session_key, title, message_count, started_at, last_activity_at, ended_at, origin_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "s-tg-1",
        "telegram",
        "agent:main:telegram:dm:123",
        "Telegram DM",
        2,
        now - 100,
        now - 20,
        null,
        JSON.stringify({ chat_name: "Kevin DM", user_name: "kvn", chat_type: "dm" }),
      );
    defaultDb
      .prepare(`INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)`)
      .run("s-tg-1", "user", "hey hermes", now - 90);
    defaultDb
      .prepare(`INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)`)
      .run("s-tg-1", "assistant", "all systems green!", now - 20);
    defaultDb.close();

    const tekDb = createTestHermesDb(NodePath.join(root, "profiles", "tek", "state.db"));
    tekDb
      .prepare(
        `INSERT INTO sessions (id, source, session_key, title, message_count, started_at, last_activity_at, ended_at, end_reason, parent_session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "20261206_gui_parent",
        "gui",
        "",
        "Spider-Verse highlights",
        1,
        now - 500,
        now - 400,
        now - 400,
        "compression",
        null,
      );
    tekDb
      .prepare(
        `INSERT INTO sessions (id, source, session_key, title, message_count, started_at, last_activity_at, ended_at, end_reason, parent_session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "20261206_gui_child",
        "gui",
        "",
        "Spider-Verse highlights",
        2,
        now - 300,
        now - 10,
        now - 10,
        "normal",
        "20261206_gui_parent",
      );
    // Excluded internal subagent session must not surface.
    tekDb
      .prepare(
        `INSERT INTO sessions (id, source, session_key, title, message_count, started_at, last_activity_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("sub-1", "subagent", null, "internal helper", 5, now - 50, now - 5, now - 5);

    tekDb
      .prepare(`INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)`)
      .run("20261206_gui_parent", "user", "first part before compression", now - 450);
    tekDb
      .prepare(`INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)`)
      .run("20261206_gui_child", "user", "second part after compression", now - 50);
    tekDb
      .prepare(`INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)`)
      .run("20261206_gui_child", "assistant", "rendered reel ready", now - 10);
    tekDb.close();

    const discovered = discoverHermesProfileDbs(root);
    expect(discovered.map((d) => d.profile)).toEqual(["default", "tek"]);

    const defaultConvs = readHermesChatConversations(discovered[0]!.dbPath, {
      profile: "default",
      sinceSeconds: now - 86_400,
      limit: 20,
      nowSeconds: now,
    })!;
    expect(defaultConvs).toHaveLength(1);
    expect(defaultConvs[0]).toMatchObject({
      profile: "default",
      platform: "telegram",
      displayName: "Kevin DM",
      running: true,
      latestMessagePreview: "all systems green!",
    });

    const tekConvs = readHermesChatConversations(discovered[1]!.dbPath, {
      profile: "tek",
      sinceSeconds: now - 86_400,
      limit: 20,
      nowSeconds: now,
    })!;
    expect(tekConvs).toHaveLength(1);
    expect(tekConvs[0]).toMatchObject({
      sessionKey: "profile:tek:session:20261206_gui_child",
      profile: "tek",
      platform: "gui",
      title: "Spider-Verse highlights",
      latestMessagePreview: "rendered reel ready",
    });

    const transcript = readHermesChatTranscript(
      discovered[1]!.dbPath,
      tekConvs[0]!.sessionKey,
      50,
      { profile: "tek", nowSeconds: now },
    )!;
    expect(transcript.messages.map((m) => m.text)).toEqual([
      "first part before compression",
      "second part after compression",
      "rendered reel ready",
    ]);
  });
});
