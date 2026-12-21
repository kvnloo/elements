// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as HermesKanbanService from "./HermesKanbanService.ts";

/**
 * Executable stub `hermes` CLI backed by a real SQLite `kanban.db` so the Effect service runs
 * through real `ChildProcessSpawner` + `resolveSpawnCommand` + `spawnAndCollect` + `node:sqlite`.
 */
function makeFakeHermesEnv() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-hermes-kanban-e2e-"));
  const kanbanHome = NodePath.join(root, "hermes");
  const intakeState = NodePath.join(root, "asks-intake");
  NodeFS.mkdirSync(kanbanHome, { recursive: true });
  NodeFS.mkdirSync(intakeState, { recursive: true });

  const dbPath = NodePath.join(kanbanHome, "kanban.db");
  const db = new NodeSqlite.DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      assignee TEXT,
      idempotency_key TEXT,
      workspace_path TEXT,
      branch_name TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 5,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER
    );
    CREATE TABLE task_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      author TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  db.close();

  const stubPath = NodePath.join(root, "fake-hermes.mjs");
  const script = `#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
if (args[0] !== "kanban") process.exit(2);
let idx = 1;
if (args[idx] === "--board") idx += 2;
const verb = args[idx++];
const home = process.env.HERMES_KANBAN_HOME || process.env.HERMES_HOME;
const db = new DatabaseSync(path.join(home, "kanban.db"));
const now = Math.floor(Date.now() / 1000);

if (verb === "create") {
  let body = "", key = null, priority = 5, assignee = null, workspace = null, branch = null;
  let title = "";
  for (let i = idx; i < args.length; i++) {
    const a = args[i];
    if (a === "--body-file") body = fs.readFileSync(args[++i], "utf8");
    else if (a === "--body") body = args[++i];
    else if (a === "--idempotency-key") key = args[++i];
    else if (a === "--priority") priority = Number(args[++i]);
    else if (a === "--assignee") assignee = args[++i];
    else if (a === "--workspace") workspace = args[++i];
    else if (a === "--branch") branch = args[++i];
    else if (a === "--created-by") i++;
    else if (a === "--json") continue;
    else if (a === "--") { title = args[++i] || ""; break; }
  }
  const existing = key
    ? db.prepare("SELECT id FROM tasks WHERE idempotency_key = ? AND status != 'archived' ORDER BY created_at DESC LIMIT 1").get(key)
    : undefined;
  if (existing) {
    console.log(JSON.stringify({ id: existing.id, reused: true }, null, 2));
    process.exit(0);
  }
  const id = "t_" + crypto.randomBytes(4).toString("hex");
  const wp = workspace && workspace.startsWith("worktree:") ? workspace.slice("worktree:".length) : workspace;
  db.prepare("INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at, started_at, completed_at) VALUES (?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)")
    .run(id, assignee, key, wp, branch, title, body, priority, now);
  console.log(JSON.stringify({ id }, null, 2));
  process.exit(0);
}

if (verb === "edit") {
  let body = null, priority = null, taskId = null;
  for (let i = idx; i < args.length; i++) {
    const a = args[i];
    if (a === "--body") body = args[++i];
    else if (a === "--priority") priority = Number(args[++i]);
    else taskId = a;
  }
  if (body !== null) db.prepare("UPDATE tasks SET body = ? WHERE id = ?").run(body, taskId);
  if (priority !== null) db.prepare("UPDATE tasks SET priority = ? WHERE id = ?").run(priority, taskId);
  process.exit(0);
}

if (verb === "comment") {
  let author = "user", taskId = null, body = "";
  for (let i = idx; i < args.length; i++) {
    const a = args[i];
    if (a === "--author") author = args[++i];
    else if (a === "--") { taskId = args[++i]; body = args[++i] || ""; break; }
  }
  db.prepare("INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, ?, ?, ?)").run(taskId, author, body, now);
  process.exit(0);
}

process.exit(2);
`;
  NodeFS.writeFileSync(stubPath, script, { mode: 0o755 });
  return { root, kanbanHome, intakeState, dbPath, stubPath };
}

function makeThread(
  threadId: ThreadId,
  overrides: Partial<OrchestrationV2AppThread> = {},
): OrchestrationV2AppThread {
  return {
    id: threadId,
    projectId: ProjectId.make("proj-1"),
    title: "Test thread",
    providerInstanceId: ProviderInstanceId.make("antigravity"),
    worktreePath: "/Volumes/Ephemeral/wt/t3-test-wt",
    branch: "feat/t3-test",
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    hermesRun: null,
    delegatedFrom: undefined,
    lineage: { relationshipToParent: "root", parentThreadId: null, rootThreadId: threadId },
    ...overrides,
  } as unknown as OrchestrationV2AppThread;
}

function overrideKanbanEnv(env: {
  readonly kanbanHome: string;
  readonly intakeState: string;
  readonly stubPath: string;
}): () => void {
  const saved = {
    HERMES_KANBAN_HOME: process.env["HERMES_KANBAN_HOME"],
    ASK_INTAKE_STATE: process.env["ASK_INTAKE_STATE"],
    HERMES_BIN: process.env["HERMES_BIN"],
    T3_HERMES_KANBAN_BRIDGE: process.env["T3_HERMES_KANBAN_BRIDGE"],
  };
  process.env["HERMES_KANBAN_HOME"] = env.kanbanHome;
  process.env["ASK_INTAKE_STATE"] = env.intakeState;
  process.env["HERMES_BIN"] = env.stubPath;
  delete process.env["T3_HERMES_KANBAN_BRIDGE"];
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

describe("HermesKanbanService", () => {
  it.live(
    "creates one ask:t3 card with --assignee t3, ignores machine turns, appends follow-ups, bounces shallow exits once, and dispatches matt FAIL receipts",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);

        const threadId = ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a");
        const delegatedId = ThreadId.make("delegated-child-1");
        const threads = new Map<ThreadId, OrchestrationV2AppThread>([
          [threadId, makeThread(threadId)],
          [
            delegatedId,
            makeThread(delegatedId, {
              lineage: {
                relationshipToParent: "subagent",
                parentThreadId: threadId,
                rootThreadId: threadId,
              } as OrchestrationV2AppThread["lineage"],
            }),
          ],
        ]);
        const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>([
          [threadId, []],
          [delegatedId, []],
        ]);
        const runsByThread = new Map<ThreadId, OrchestrationV2Run[]>([[threadId, []]]);
        const itemsByThread = new Map<ThreadId, OrchestrationV2TurnItem[]>([[threadId, []]]);
        const requestsByThread = new Map<ThreadId, OrchestrationV2RuntimeRequest[]>([
          [threadId, []],
        ]);
        const dispatched: OrchestrationV2ServerCommand[] = [];

        const testLayer = HermesKanbanService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(Orchestrator.OrchestratorV2)({
                streamDomainEvents: Stream.empty,
                dispatch: (command) =>
                  Effect.sync(() => {
                    dispatched.push(command);
                    return { sequence: dispatched.length, storedEvents: [] };
                  }),
              }),
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                findThread: (id) => Effect.sync(() => threads.get(id) ?? null),
                getThreadRecords: (id) =>
                  Effect.sync(
                    () =>
                      ({
                        thread: threads.get(id),
                        messages: messagesByThread.get(id) ?? [],
                        runs: runsByThread.get(id) ?? [],
                        turnItems: itemsByThread.get(id) ?? [],
                        runtimeRequests: requestsByThread.get(id) ?? [],
                      }) as never,
                  ),
              }),
              // Note: Hermes chat provider is DISABLED here, matching Kevin's live Studio config
              // where Antigravity/Claude/Codex run in T3 alongside a local ~/.hermes/kanban.db.
              ServerSettings.layerTest({
                providerInstances: {
                  [ProviderInstanceId.make("hermes")]: {
                    driver: ProviderDriverKind.make("hermes"),
                    enabled: false,
                  },
                },
              }),
              ServerConfig.layerTest(env.root, { prefix: "t3-kanban-state-" }),
            ),
          ),
          Layer.provide(NodeServices.layer),
        );

        try {
          yield* Effect.gen(function* () {
            const service = yield* HermesKanbanService.HermesKanbanService;

            // 1. Negative controls: agent message and delegated subagent thread create ZERO cards
            const agentMsg = {
              id: MessageId.make("msg-agent-1"),
              threadId,
              role: "user",
              createdBy: "agent",
              creationSource: "server",
              text: "fix everything right now",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            yield* service.handleEvent({
              type: "message.updated",
              threadId,
              payload: agentMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const subagentMsg = {
              id: MessageId.make("msg-sub-1"),
              threadId: delegatedId,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "fix everything in child thread",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            yield* service.handleEvent({
              type: "message.updated",
              threadId: delegatedId,
              payload: subagentMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const dbCheck0 = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const count0 = (dbCheck0.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }).c;
            dbCheck0.close();
            expect(count0).toBe(0);

            // 2. Human web ask creates ONE card assigned to `t3` with worktree/branch & default checks
            const humanMsg1 = {
              id: MessageId.make("msg-human-1"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "fix the sidebar glass blur and add a unit test for it",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadId)!.push(humanMsg1);
            yield* service.handleEvent({
              type: "message.updated",
              threadId,
              payload: humanMsg1,
            } as unknown as OrchestrationV2DomainEvent);

            const dbCheck1 = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const rows1 = dbCheck1
              .prepare("SELECT id, assignee, idempotency_key, workspace_path, branch_name, body FROM tasks")
              .all() as Array<Record<string, string>>;
            dbCheck1.close();
            expect(rows1.length).toBe(1);
            const cardId = rows1[0]!["id"]!;
            expect(rows1[0]!["assignee"]).toBe("t3");
            expect(rows1[0]!["idempotency_key"]).toBe(`ask:t3:${threadId}`);
            expect(rows1[0]!["workspace_path"]).toBe("/Volumes/Ephemeral/wt/t3-test-wt");
            expect(rows1[0]!["branch_name"]).toBe("feat/t3-test");
            expect(rows1[0]!["body"]).toContain(`kanban-ro ${cardId} --comments`);
            expect(rows1[0]!["body"]).toContain("<!-- ask-quote -->");

            // 3. Follow-up human message appends a comment to the existing open card (no 2nd card)
            const humanMsg2 = {
              id: MessageId.make("msg-human-2"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "mobile",
              text: "also keep dark mode contrast crisp",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadId)!.push(humanMsg2);
            yield* service.handleEvent({
              type: "message.updated",
              threadId,
              payload: humanMsg2,
            } as unknown as OrchestrationV2DomainEvent);

            const dbCheck2 = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const taskCount2 = (dbCheck2.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }).c;
            const comments2 = dbCheck2
              .prepare("SELECT author, body FROM task_comments WHERE task_id = ?")
              .all(cardId) as Array<{ author: string; body: string }>;
            dbCheck2.close();
            expect(taskCount2).toBe(1);
            expect(comments2.length).toBe(1);
            expect(comments2[0]?.author).toBe("kevin");
            expect(comments2[0]?.body).toContain("also keep dark mode contrast crisp");

            // 4. Shallow run completion dispatches exactly ONE bounce, never twice for same userMessageId
            const run1 = {
              id: RunId.make("run-1"),
              threadId,
              ordinal: 1,
              userMessageId: humanMsg1.id,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadId)!.push(run1);
            itemsByThread.get(threadId)!.push(
              {
                id: TurnItemId.make("ti-1"),
                threadId,
                runId: run1.id,
                nodeId: NodeId.make("n-1"),
                ordinal: 1,
                status: "completed",
                type: "assistant_message",
                text: "I checked the sidebar file. Want me to apply the fix now?",
                streaming: false,
              } as unknown as OrchestrationV2TurnItem,
            );
            yield* service.handleEvent({
              type: "run.updated",
              threadId,
              payload: run1,
            } as unknown as OrchestrationV2DomainEvent);
            yield* service.handleEvent({
              type: "run.updated",
              threadId,
              payload: run1,
            } as unknown as OrchestrationV2DomainEvent);

            expect(dispatched.length).toBe(1);
            const bounce1 = dispatched[0] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(bounce1.type).toBe("message.dispatch");
            expect(bounce1.createdBy).toBe("agent");
            expect(bounce1.creationSource).toBe("server");
            expect(bounce1.text).toContain(cardId);

            // 5. Independent reviewer (matt) writes FAIL receipt -> syncReviews dispatches exact failed items once
            const reviewsDir = NodePath.join(env.intakeState, "reviews");
            NodeFS.mkdirSync(reviewsDir, { recursive: true });
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardId}.json`),
              JSON.stringify({
                card: cardId,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797868500,
                body_sha: "sha-1",
                problems: ["item 2: unit test missing for mobile blur"],
              }),
            );

            yield* service.syncReviews;
            yield* service.syncReviews; // idempotent: same receipt never dispatches twice

            expect(dispatched.length).toBe(2);
            const reviewBounce = dispatched[1] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(reviewBounce.text).toContain(`review FAIL: ${cardId} by matt`);
            expect(reviewBounce.text).toContain("item 2: unit test missing for mobile blur");
            expect(reviewBounce.text).toContain(`ask_review.py submit ${cardId}`);

            // 6. Once the card is done, a new human ask in the same thread starts a fresh cycle card
            const dbClose = new NodeSqlite.DatabaseSync(env.dbPath);
            dbClose.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(cardId);
            dbClose.close();

            const humanMsg3 = {
              id: MessageId.make("msg-human-3"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "refactor the notification badge component next",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadId)!.push(humanMsg3);
            yield* service.handleEvent({
              type: "message.updated",
              threadId,
              payload: humanMsg3,
            } as unknown as OrchestrationV2DomainEvent);

            const dbCheck3 = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const allCards = dbCheck3
              .prepare("SELECT id, idempotency_key, assignee FROM tasks ORDER BY created_at ASC")
              .all() as Array<Record<string, string>>;
            dbCheck3.close();
            expect(allCards.length).toBe(2);
            expect(allCards[1]!["idempotency_key"]).toBe(`ask:t3:${threadId}~msg-human-3`);
            expect(allCards[1]!["assignee"]).toBe("t3");
          }).pipe(Effect.provide(testLayer));
        } finally {
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );
});
