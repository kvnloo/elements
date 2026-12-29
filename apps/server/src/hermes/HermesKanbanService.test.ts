// oxlint-disable effecttsgo/node-builtin-import, t3code/no-mock-soup-in-tests -- builds real Hermes Kanban SQLite fixtures and stubs Orchestrator/ProjectionStore.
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
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ServerCommand,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as HermesKanbanService from "./HermesKanbanService.ts";
import { buildAskContract, renderAskCardBody, sha256Hex } from "./hermesKanbanState.ts";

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
    CREATE TABLE task_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL,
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
    // Match real Hermes CLI (_task_to_dict): NEVER emits a 'reused' field!
    console.log(JSON.stringify({ id: existing.id }, null, 2));
    process.exit(0);
  }
  const id = "t_" + crypto.randomBytes(4).toString("hex");
  const wp = workspace && workspace.startsWith("worktree:") ? workspace.slice("worktree:".length) : workspace;
  db.prepare("INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at, started_at, completed_at) VALUES (?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)")
    .run(id, assignee, key, wp, branch, title, body, priority, now);
  console.log(JSON.stringify({ id }, null, 2));
  process.exit(0);
}

if (verb === "block") {
  if (process.env.FAKE_HERMES_FAIL_BLOCK === "1") {
    console.error("simulated block failure");
    process.exit(1);
  }
  let taskId = null;
  const reasonParts = [];
  for (let i = idx; i < args.length; i++) {
    const a = args[i];
    if (a === "--kind") i++;
    else if (!taskId) taskId = a;
    else reasonParts.push(a);
  }
  db.prepare("UPDATE tasks SET status = 'blocked' WHERE id = ?").run(taskId);
  db.prepare("INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, 't3-bridge', ?, ?)").run(taskId, reasonParts.join(" "), now);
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

if (verb === "archive") {
  const taskId = args[idx];
  db.prepare("UPDATE tasks SET status = 'archived' WHERE id = ?").run(taskId);
  process.exit(0);
}

if (verb === "request-review") {
  let reviewer = "matt", taskId = null;
  for (let i = idx; i < args.length; i++) {
    const a = args[i];
    if (a === "--reviewer") reviewer = args[++i];
    else if (a === "--summary") i++;
    else taskId = a;
  }
  db.prepare("UPDATE tasks SET status = 'review', assignee = ? WHERE id = ?").run(reviewer, taskId);
  process.exit(0);
}

process.exit(2);
`;
  NodeFS.writeFileSync(stubPath, script, { mode: 0o755 });

  // Compatible fake ask_review.py (carries _submit_actor + EXTERNAL_HARNESS_OWNERS like kvnloo/home#1112).
  const askReviewPath = NodePath.join(root, "fake-ask-review.py");
  const askReviewScript = `#!/usr/bin/env python3
import os, sqlite3, sys
EXTERNAL_HARNESS_OWNERS = frozenset({'t3', 'agy'})
def _submit_actor(row):
    return 't3'
verb = sys.argv[1]
card = sys.argv[2]
home = os.environ.get('ASK_KANBAN_HOME') or os.environ.get('HERMES_KANBAN_HOME')
conn = sqlite3.connect(os.path.join(home, 'kanban.db'))
if verb == 'submit':
    conn.execute("UPDATE tasks SET status = 'review', assignee = 'matt' WHERE id = ?", (card,))
    conn.commit()
    print(f'{card} -> review by matt (implementer t3)')
    sys.exit(0)
sys.exit(2)
`;
  NodeFS.writeFileSync(askReviewPath, askReviewScript, { mode: 0o755 });

  // Legacy incompatible ask_review.py (predates kvnloo/home#1112).
  const oldAskReviewPath = NodePath.join(root, "old-ask-review.py");
  NodeFS.writeFileSync(oldAskReviewPath, "#!/usr/bin/env python3\ndef cmd_submit(a): pass\n", {
    mode: 0o755,
  });

  return { root, kanbanHome, intakeState, dbPath, stubPath, askReviewPath, oldAskReviewPath };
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

function setKanbanBounceFlags(flags: {
  readonly shallow?: string | undefined;
  readonly closeout?: string | undefined;
}): () => void {
  const prevShallow = process.env["T3_HERMES_KANBAN_SHALLOW_BOUNCE"];
  const prevCloseout = process.env["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"];
  if ("shallow" in flags) {
    if (flags.shallow === undefined) delete process.env["T3_HERMES_KANBAN_SHALLOW_BOUNCE"];
    else process.env["T3_HERMES_KANBAN_SHALLOW_BOUNCE"] = flags.shallow;
  }
  if ("closeout" in flags) {
    if (flags.closeout === undefined) delete process.env["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"];
    else process.env["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"] = flags.closeout;
  }
  return () => {
    if (prevShallow === undefined) delete process.env["T3_HERMES_KANBAN_SHALLOW_BOUNCE"];
    else process.env["T3_HERMES_KANBAN_SHALLOW_BOUNCE"] = prevShallow;
    if (prevCloseout === undefined) delete process.env["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"];
    else process.env["T3_HERMES_KANBAN_CLOSEOUT_BOUNCE"] = prevCloseout;
  };
}

function setFakeHermesFailBlockEnv(value: string | undefined): string | undefined {
  const prev = process.env["FAKE_HERMES_FAIL_BLOCK"];
  if (value === undefined) delete process.env["FAKE_HERMES_FAIL_BLOCK"];
  else process.env["FAKE_HERMES_FAIL_BLOCK"] = value;
  return prev;
}

function overrideKanbanEnv(env: {
  readonly kanbanHome: string;
  readonly intakeState: string;
  readonly stubPath: string;
  readonly askReviewPath: string;
}): () => void {
  const saved = {
    HERMES_KANBAN_HOME: process.env["HERMES_KANBAN_HOME"],
    ASK_INTAKE_STATE: process.env["ASK_INTAKE_STATE"],
    HERMES_BIN: process.env["HERMES_BIN"],
    T3_HERMES_KANBAN_BRIDGE: process.env["T3_HERMES_KANBAN_BRIDGE"],
    T3_ASK_REVIEW_SCRIPT: process.env["T3_ASK_REVIEW_SCRIPT"],
  };
  process.env["HERMES_KANBAN_HOME"] = env.kanbanHome;
  process.env["ASK_INTAKE_STATE"] = env.intakeState;
  process.env["HERMES_BIN"] = env.stubPath;
  process.env["T3_ASK_REVIEW_SCRIPT"] = env.askReviewPath;
  delete process.env["T3_HERMES_KANBAN_BRIDGE"];
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

function setAskReviewScriptEnv(scriptPath: string | undefined): string | undefined {
  const prev = process.env["T3_ASK_REVIEW_SCRIPT"];
  if (scriptPath === undefined) delete process.env["T3_ASK_REVIEW_SCRIPT"];
  else process.env["T3_ASK_REVIEW_SCRIPT"] = scriptPath;
  return prev;
}

describe("HermesKanbanService", () => {
  it.live(
    "enforces full closed loop: rejects machine/vent rot, tracks verbatim contract, bounces shallow exits + unverified closeout, auto-submits to matt, and bounces both FAIL receipts and native changes_requested",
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
              // Hermes chat provider DISABLED (matching live Studio settings with local ~/.hermes/kanban.db).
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

            // AP1 & AP2: machine turns, delegated threads, workflow scripts, citation-acks, and vents create ZERO cards
            const nonAskEvents: Array<OrchestrationV2ConversationMessage> = [
              {
                id: MessageId.make("msg-agent-1"),
                threadId,
                role: "user",
                createdBy: "agent",
                creationSource: "server",
                text: "fix everything right now and add tests",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
              {
                id: MessageId.make("msg-sub-1"),
                threadId: delegatedId,
                role: "user",
                createdBy: "user",
                creationSource: "web",
                text: "fix everything in child thread and verify",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
              {
                id: MessageId.make("msg-wf-1"),
                threadId,
                role: "user",
                createdBy: "user",
                creationSource: "web",
                workflowScript: true,
                text: "build and test every package",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
              {
                id: MessageId.make("msg-quote-ack"),
                threadId,
                role: "user",
                createdBy: "user",
                creationSource: "mobile",
                text: "[Assistant quote](t3-citation://v1/p/t/m?text=Long+assistant+proposal+to+rebuild+everything) ya go",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
              {
                id: MessageId.make("msg-vent"),
                threadId,
                role: "user",
                createdBy: "user",
                creationSource: "mobile",
                text: "hmm but I literally have 0 clue how to fix this other than asking u to do it 50 times",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
            ];
            for (const msg of nonAskEvents) {
              yield* service.handleEvent({
                type: "message.updated",
                threadId: msg.threadId,
                payload: msg,
              } as unknown as OrchestrationV2DomainEvent);
            }

            const dbCheck0 = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (dbCheck0.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }).c,
            ).toBe(0);
            dbCheck0.close();

            // 2. Real multi-clause human ask creates ONE card assigned to `t3` + journal row WITH text_sha
            const askText = "fix the sidebar glass blur. and then add a regression test for mobile";
            const humanMsg1 = {
              id: MessageId.make("msg-human-1"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: askText,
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
              .prepare(
                "SELECT id, assignee, idempotency_key, workspace_path, branch_name, body FROM tasks",
              )
              .all() as Array<Record<string, string>>;
            dbCheck1.close();
            expect(rows1.length).toBe(1);
            const cardId = rows1[0]!["id"]!;
            expect(rows1[0]!["assignee"]).toBe("t3");
            expect(rows1[0]!["idempotency_key"]).toBe(`ask:t3:${threadId}`);
            // Never bind the thread's live worktree to the card (Hermes _cleanup_workspace would remove it).
            expect(rows1[0]!["workspace_path"]).toBeNull();
            expect(rows1[0]!["branch_name"]).toBeNull();
            expect(rows1[0]!["body"]).toContain(`kanban-ro ${cardId} --check-item 1`);
            expect(rows1[0]!["body"]).toContain("<!-- ask-quote -->");

            const journal1 = NodeFS.readFileSync(
              NodePath.join(env.intakeState, "journal.jsonl"),
              "utf8",
            )
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>);
            expect(journal1[0]?.["text_sha"]).toBe(sha256Hex(askText));
            expect(journal1[0]?.["outcome"]).toBe("card");

            // 3. Follow-up appends a comment WITH text_sha in journal (no 2nd card)
            const followupText = "also keep dark mode contrast crisp";
            const humanMsg2 = {
              id: MessageId.make("msg-human-2"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "mobile",
              text: followupText,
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
            expect(
              (dbCheck2.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }).c,
            ).toBe(1);
            const comments2 = dbCheck2
              .prepare("SELECT author, body FROM task_comments WHERE task_id = ?")
              .all(cardId) as Array<{ author: string; body: string }>;
            dbCheck2.close();
            expect(comments2.length).toBe(1);
            expect(comments2[0]?.author).toBe("kevin");
            expect(comments2[0]?.body).toContain(followupText);

            // 4. AP4: Shallow exit (0 edits + permission deflection) dispatches ONE shallow bounce
            const run1 = {
              id: RunId.make("run-1"),
              threadId,
              ordinal: 1,
              userMessageId: humanMsg1.id,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadId)!.push(run1);
            itemsByThread.get(threadId)!.push({
              id: TurnItemId.make("ti-1"),
              threadId,
              runId: run1.id,
              nodeId: NodeId.make("n-1"),
              ordinal: 1,
              status: "completed",
              type: "assistant_message",
              text: "I checked the sidebar file. Want me to apply the fix now?",
              streaming: false,
            } as unknown as OrchestrationV2TurnItem);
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
            expect(bounce1.createdBy).toBe("agent");
            expect(bounce1.creationSource).toBe("server");
            expect(bounce1.text).toContain(
              `[Hermes Kanban shallow-exit check (Hermes Kanban card ${cardId})]`,
            );

            // 5. AP5: Agent edits 1 file on shallow-bounce turn but skips verifying clauses / ITEM n DONE
            // -> bridge posts factual t3-bridge comment (never forging ITEM n DONE) + ONE closeout bounce
            const run2 = {
              id: RunId.make("run-2"),
              threadId,
              ordinal: 2,
              userMessageId: bounce1.messageId,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadId)!.push(run2);
            itemsByThread.get(threadId)!.push({
              id: TurnItemId.make("ti-2"),
              threadId,
              runId: run2.id,
              nodeId: NodeId.make("n-2"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "apps/mobile/Sidebar.tsx",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId,
              payload: run2,
            } as unknown as OrchestrationV2DomainEvent);
            // Re-emitting does not bounce closeout twice
            yield* service.handleEvent({
              type: "run.updated",
              threadId,
              payload: run2,
            } as unknown as OrchestrationV2DomainEvent);

            expect(dispatched.length).toBe(2);
            const closeoutBounce = dispatched[1] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(closeoutBounce.text).toContain(`[Hermes Kanban contract closeout: ${cardId}]`);
            expect(closeoutBounce.text).toContain("fix the sidebar glass blur.");
            expect(closeoutBounce.text).toContain('2. "add a regression test for mobile"');

            const dbCheckCloseout = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const bridgeComments = dbCheckCloseout
              .prepare("SELECT body FROM task_comments WHERE task_id = ? AND author = 't3-bridge'")
              .all(cardId) as Array<{ body: string }>;
            dbCheckCloseout.close();
            expect(bridgeComments.length).toBe(1);
            expect(bridgeComments[0]?.body).not.toMatch(/ITEM \d+ DONE:/);

            // 6. Agent records real ITEM 1 DONE & ITEM 2 DONE on closeout turn -> auto-submits to matt!
            const dbRecordDone = new NodeSqlite.DatabaseSync(env.dbPath);
            dbRecordDone
              .prepare(
                "INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, 't3', ?, 100)",
              )
              .run(cardId, "ITEM 1 DONE: apps/mobile/Sidebar.tsx");
            dbRecordDone
              .prepare(
                "INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, 't3', ?, 101)",
              )
              .run(cardId, "ITEM 2 DONE: commit 1234abcd");
            dbRecordDone.close();

            const run3 = {
              id: RunId.make("run-3"),
              threadId,
              ordinal: 3,
              userMessageId: closeoutBounce.messageId,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadId)!.push(run3);
            yield* service.handleEvent({
              type: "run.updated",
              threadId,
              payload: run3,
            } as unknown as OrchestrationV2DomainEvent);

            const dbCheckSub = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const afterSub = dbCheckSub
              .prepare("SELECT status, assignee FROM tasks WHERE id = ?")
              .get(cardId) as { status: string; assignee: string };
            dbCheckSub.close();
            expect(afterSub.status).toBe("review");
            expect(afterSub.assignee).toBe("matt");

            // 7a. AP7: While card is still in `review` (matt hasn't reopened it), FAIL receipt is NOT bounced yet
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
            expect(dispatched.length).toBe(2);

            // Once matt reopens card back to ready/t3 with BOTH a FAIL receipt AND a same-round
            // native `changes_requested` event -> syncReviews deduplicates and bounces ONCE, not twice.
            const dbReopen = new NodeSqlite.DatabaseSync(env.dbPath);
            dbReopen
              .prepare("UPDATE tasks SET status = 'ready', assignee = 't3' WHERE id = ?")
              .run(cardId);
            dbReopen
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797868505)",
              )
              .run(
                cardId,
                JSON.stringify({
                  reason: "same-round duplicate event must not consume bounce #2",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbReopen.close();

            yield* service.syncReviews;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(3);
            const reviewBounce1 = dispatched[2] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(reviewBounce1.text).toContain(`review FAIL: ${cardId} by matt`);
            expect(reviewBounce1.text).toContain("item 2: unit test missing for mobile blur");

            // 7b. A later distinct native Hermes `kanban_request_changes` event (>120s later) bounces (2nd bounce)
            const dbNativeChanges = new NodeSqlite.DatabaseSync(env.dbPath);
            dbNativeChanges
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797868900)",
              )
              .run(
                cardId,
                JSON.stringify({
                  reason: "snapshot test still failing on dark mode",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbNativeChanges.close();

            yield* service.syncReviews;
            expect(dispatched.length).toBe(4);
            const reviewBounce2 = dispatched[3] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(reviewBounce2.text).toContain("snapshot test still failing on dark mode");

            // Bounce cap (MAX_REVIEW_BOUNCES_PER_CARD = 2): a 3rd FAIL event escalates via `block --kind needs_input`
            // instead of silently leaving the card stuck in ready/t3, and never dispatches a 3rd bounce.
            const dbThirdFail = new NodeSqlite.DatabaseSync(env.dbPath);
            dbThirdFail
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797869200)",
              )
              .run(
                cardId,
                JSON.stringify({
                  reason: "third bounce must escalate",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbThirdFail.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(4);

            const dbCheckEsc = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const escRow = dbCheckEsc
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(cardId) as { status: string };
            const escComments = dbCheckEsc
              .prepare(
                "SELECT body FROM task_comments WHERE task_id = ? AND body LIKE '%t3-kanban-escalation%'",
              )
              .all(cardId) as Array<{ body: string }>;
            dbCheckEsc.close();
            expect(escRow.status).toBe("blocked");
            expect(escComments.length).toBe(1);

            // 8. Once card is done, a new trackable ask in the same thread starts a fresh cycle card
            const dbClose = new NodeSqlite.DatabaseSync(env.dbPath);
            dbClose.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(cardId);
            dbClose.close();

            const humanMsg3 = {
              id: MessageId.make("msg-human-3"),
              threadId,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "refactor the notification badge component and add unit tests next",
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

  it.live(
    "preserves quote across restart, isolates threads/profiles, spawns linked follow-up cards, guards drops, refuses old ask_review.py, and escalates archived threads",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);

        const threadA = ThreadId.make("aaaaaaaa-1111-2222-3333-444444444444");
        const threadB = ThreadId.make("bbbbbbbb-1111-2222-3333-444444444444");
        const threadArchived = ThreadId.make("cccccccc-1111-2222-3333-444444444444");
        const originalQuote =
          "can u just have t3 hook into Hermes kanban and use the same systems?";
        const preCardId = "t_deadbeef";
        const nowMs = yield* Clock.currentTimeMillis;
        const preBody = renderAskCardBody(
          originalQuote,
          {
            threadId: threadA,
            messageId: "pre-msg",
            platform: "web",
            key: `ask:t3:${threadA}`,
            tsMs: nowMs - 60_000,
          },
          buildAskContract(originalQuote, preCardId),
        );

        // Pre-seed an open ask card BEFORE the service boots (simulating a T3 server restart),
        // plus an archived-thread card with a FAIL receipt.
        const archivedCardId = "t_aabbccdd";
        const dbSeed = new NodeSqlite.DatabaseSync(env.dbPath);
        dbSeed
          .prepare(
            "INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at) VALUES (?, 'ready', 't3', ?, NULL, NULL, ?, ?, 5, ?)",
          )
          .run(
            preCardId,
            `ask:t3:${threadA}`,
            `ask: ${originalQuote}`,
            preBody,
            Math.floor(nowMs / 1000) - 60,
          );
        dbSeed
          .prepare(
            "INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at) VALUES (?, 'ready', 't3', ?, NULL, NULL, ?, ?, 5, ?)",
          )
          .run(
            archivedCardId,
            `ask:t3:${threadArchived}`,
            "ask: archived thread card",
            preBody,
            Math.floor(nowMs / 1000) - 60,
          );
        dbSeed.close();

        const reviewsDir = NodePath.join(env.intakeState, "reviews");
        NodeFS.mkdirSync(reviewsDir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(reviewsDir, `${archivedCardId}.json`),
          JSON.stringify({
            card: archivedCardId,
            board: "default",
            verdict: "fail",
            reviewer: "matt",
            owner: "t3",
            at: Math.floor(nowMs / 1000) - 10,
            body_sha: sha256Hex(preBody),
            problems: ["item 1: check failed"],
          }),
        );

        const threads = new Map<ThreadId, OrchestrationV2AppThread>([
          [threadA, makeThread(threadA, { worktreePath: null, branch: null })],
          [threadB, makeThread(threadB, { worktreePath: null, branch: null })],
          [
            threadArchived,
            makeThread(threadArchived, {
              worktreePath: null,
              branch: null,
              archivedAt: "2026-12-21T00:00:00.000Z" as never,
            }),
          ],
        ]);
        const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>([
          [threadA, []],
          [threadB, []],
          [threadArchived, []],
        ]);
        const itemsByThread = new Map<ThreadId, OrchestrationV2TurnItem[]>([
          [threadA, []],
          [threadB, []],
          [threadArchived, []],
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
                        runs: [],
                        turnItems: itemsByThread.get(id) ?? [],
                        runtimeRequests: [],
                      }) as never,
                  ),
              }),
              ServerSettings.layerTest({ providerInstances: {} }),
              ServerConfig.layerTest(env.root, { prefix: "t3-kanban-restart-" }),
            ),
          ),
          Layer.provide(NodeServices.layer),
        );

        try {
          yield* Effect.gen(function* () {
            const service = yield* HermesKanbanService.HermesKanbanService;

            // 1. After restart (empty stateRef), short non-trackable follow-up on threadA comments on preCardId without overwriting its quote
            const followMsg = {
              id: MessageId.make("post-restart-1"),
              threadId: threadA,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "also keep dark mode contrast crisp",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadA,
              payload: followMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterRestart = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const taskAfterRestart = dbAfterRestart
              .prepare("SELECT body FROM tasks WHERE id = ?")
              .get(preCardId) as { body: string };
            const countA1 = (
              dbAfterRestart
                .prepare("SELECT COUNT(*) as c FROM tasks WHERE idempotency_key LIKE ?")
                .get(`ask:t3:${threadA}%`) as { c: number }
            ).c;
            dbAfterRestart.close();
            expect(countA1).toBe(1);
            expect(taskAfterRestart.body).toContain(originalQuote);

            // 2. Follow-up carrying NEW trackable work on threadA spawns a linked follow-up card (so it cannot close silently under preCardId)
            const followNewWork = {
              id: MessageId.make("post-restart-new-work"),
              threadId: threadA,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "Also deploy the new gateway and verify the logging service.",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadA,
              payload: followNewWork,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterFollowAsk = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const threadACards = dbAfterFollowAsk
              .prepare(
                "SELECT id, body FROM tasks WHERE idempotency_key LIKE ? ORDER BY created_at ASC",
              )
              .all(`ask:t3:${threadA}%`) as Array<{ id: string; body: string }>;
            dbAfterFollowAsk.close();
            expect(threadACards.length).toBe(2);
            expect(threadACards[0]?.body).toContain(originalQuote);
            expect(threadACards[1]?.body).toContain(`follow-up to default/${preCardId}`);

            // 3. Cross-thread isolation (Opus P1.3): threadB sending identical text NEVER hijacks threadA's card,
            // and "drop it" on threadB NEVER archives threadA's card.
            const threadBAsk = {
              id: MessageId.make("thread-b-msg-1"),
              threadId: threadB,
              role: "user",
              createdBy: "user",
              creationSource: "mobile",
              text: originalQuote,
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadB,
              payload: threadBAsk,
            } as unknown as OrchestrationV2DomainEvent);

            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadB,
              payload: {
                id: MessageId.make("thread-b-drop"),
                threadId: threadB,
                role: "user",
                createdBy: "user",
                creationSource: "mobile",
                text: "drop it",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterBDrop = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const cardAStatus = dbAfterBDrop
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(preCardId) as { status: string };
            dbAfterBDrop.close();
            expect(cardAStatus.status).toBe("ready");

            // 4. Negated drop AND mismatched `drop t_99999999` never archive threadA's cards
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadA,
              payload: {
                id: MessageId.make("neg-drop"),
                threadId: threadA,
                role: "user",
                createdBy: "user",
                creationSource: "mobile",
                text: "Please do not drop it. Keep working on it.",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
            } as unknown as OrchestrationV2DomainEvent);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadA,
              payload: {
                id: MessageId.make("wrong-id-drop"),
                threadId: threadA,
                role: "user",
                createdBy: "user",
                creationSource: "mobile",
                text: "drop t_99999999",
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterFalseDrops = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbAfterFalseDrops
                  .prepare("SELECT status FROM tasks WHERE id = ?")
                  .get(preCardId) as { status: string }
              ).status,
            ).toBe("ready");
            dbAfterFalseDrops.close();

            // 5. Explicit `drop <preCardId>` archives preCardId + writes outcome="drop" with text_sha
            const dropMsg = {
              id: MessageId.make("drop-1"),
              threadId: threadA,
              role: "user",
              createdBy: "user",
              creationSource: "mobile",
              text: `drop ${preCardId}`,
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadA)!.push(dropMsg);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadA,
              payload: dropMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterDrop = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const droppedRow = dbAfterDrop
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(preCardId) as { status: string };
            dbAfterDrop.close();
            expect(droppedRow.status).toBe("archived");

            const journalRows = NodeFS.readFileSync(
              NodePath.join(env.intakeState, "journal.jsonl"),
              "utf8",
            )
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>);
            const dropRow = journalRows.find(
              (r) => r["outcome"] === "drop" && r["card"] === preCardId,
            );
            expect(dropRow?.["text_sha"]).toBe(sha256Hex(`drop ${preCardId}`));

            // 6. Deploy-order guard (Opus P1.4 + P2.9): pointing T3_ASK_REVIEW_SCRIPT at an old ask_review.py
            // without _submit_actor REFUSES auto-submit and never falls back to raw request-review.
            const prevScript = setAskReviewScriptEnv(env.oldAskReviewPath);
            const followCardId = threadACards[1]!.id;
            const dbEv = new NodeSqlite.DatabaseSync(env.dbPath);
            dbEv
              .prepare(
                "INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, 't3', ?, 200)",
              )
              .run(followCardId, "ITEM 1 DONE: apps/server/src/hermes/HermesKanbanService.ts");
            dbEv
              .prepare(
                "INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, 't3', ?, 201)",
              )
              .run(followCardId, "ITEM 2 DONE: commit 1234abcd");
            dbEv.close();
            messagesByThread.get(threadA)!.push(followNewWork);
            itemsByThread.get(threadA)!.push({
              id: TurnItemId.make("ti-old-script"),
              threadId: threadA,
              runId: RunId.make("run-old-script"),
              nodeId: NodeId.make("n-old"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "apps/server/src/hermes/HermesKanbanService.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadA,
              payload: {
                id: RunId.make("run-old-script"),
                threadId: threadA,
                ordinal: 1,
                userMessageId: followNewWork.id,
                status: "completed",
              },
            } as unknown as OrchestrationV2DomainEvent);
            setAskReviewScriptEnv(prevScript);

            const dbAfterOldScript = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbAfterOldScript
                  .prepare("SELECT status FROM tasks WHERE id = ?")
                  .get(followCardId) as { status: string }
              ).status,
            ).toBe("ready");
            dbAfterOldScript.close();

            // Positive control: once ask_review.py IS compatible, the next completed run submits to review/matt
            itemsByThread.get(threadA)!.push({
              id: TurnItemId.make("ti-new-script"),
              threadId: threadA,
              runId: RunId.make("run-new-script"),
              nodeId: NodeId.make("n-new"),
              ordinal: 2,
              status: "completed",
              type: "file_change",
              fileName: "apps/server/src/hermes/HermesKanbanService.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadA,
              payload: {
                id: RunId.make("run-new-script"),
                threadId: threadA,
                ordinal: 2,
                userMessageId: followNewWork.id,
                status: "completed",
              },
            } as unknown as OrchestrationV2DomainEvent);
            const dbAfterNewScript = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              dbAfterNewScript
                .prepare("SELECT status, assignee FROM tasks WHERE id = ?")
                .get(followCardId) as { status: string; assignee: string },
            ).toEqual({ status: "review", assignee: "matt" });
            dbAfterNewScript.close();

            // 7. Unreachable (archived) thread FAIL receipt escalates card to `blocked` instead of spinning forever
            yield* service.syncReviews;
            const dbAfterArchEsc = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbAfterArchEsc
                  .prepare("SELECT status FROM tasks WHERE id = ?")
                  .get(archivedCardId) as { status: string }
              ).status,
            ).toBe("blocked");
            dbAfterArchEsc.close();
            expect(dispatched.length).toBe(0);
          }).pipe(Effect.provide(testLayer));
        } finally {
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );

  it.live(
    "retries failed shallow-exit and closeout dispatches, deduplicates cross-sweep review pairs, retries transient projection read errors, and retries failed block escalations",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);
        const prevFailBlock = setFakeHermesFailBlockEnv(undefined);

        const threadDispatch = ThreadId.make("dddddddd-1111-2222-3333-444444444444");
        const threadReceiptFirst = ThreadId.make("eeeeeeee-1111-2222-3333-444444444444");
        const threadEventFirst = ThreadId.make("ffffffff-1111-2222-3333-444444444444");
        const threadTransientRead = ThreadId.make("11111111-2222-3333-4444-555555555555");
        const threadBlockRetry = ThreadId.make("22222222-3333-4444-5555-666666666666");

        const threads = new Map<ThreadId, OrchestrationV2AppThread>([
          [threadDispatch, makeThread(threadDispatch)],
          [threadReceiptFirst, makeThread(threadReceiptFirst)],
          [threadEventFirst, makeThread(threadEventFirst)],
          [threadTransientRead, makeThread(threadTransientRead)],
          [threadBlockRetry, makeThread(threadBlockRetry)],
        ]);
        const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>([
          [threadDispatch, []],
          [threadReceiptFirst, []],
          [threadEventFirst, []],
          [threadTransientRead, []],
          [threadBlockRetry, []],
        ]);
        const itemsByThread = new Map<ThreadId, OrchestrationV2TurnItem[]>([
          [threadDispatch, []],
          [threadReceiptFirst, []],
          [threadEventFirst, []],
          [threadTransientRead, []],
          [threadBlockRetry, []],
        ]);
        const runsByThread = new Map<ThreadId, OrchestrationV2Run[]>([
          [threadDispatch, []],
          [threadReceiptFirst, []],
          [threadEventFirst, []],
          [threadTransientRead, []],
          [threadBlockRetry, []],
        ]);
        const dispatched: OrchestrationV2ServerCommand[] = [];
        let failNextDispatch = false;
        let failReadForThread: ThreadId | null = null;

        const baseDeps = Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({
            dispatch: (command) =>
              Effect.suspend(() => {
                if (failNextDispatch) {
                  failNextDispatch = false;
                  return Effect.die(new Error("transient dispatch failure"));
                }
                dispatched.push(command);
                return Effect.succeed({ sequence: dispatched.length, storedEvents: [] });
              }),
            streamDomainEvents: Stream.empty,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            findThread: (tid) => Effect.sync(() => threads.get(tid) ?? null),
            getThreadRecords: (tid) =>
              Effect.gen(function* () {
                if (failReadForThread === tid) {
                  failReadForThread = null;
                  return yield* new ProjectionStore.ProjectionStoreReadError({
                    threadId: tid,
                    cause: new Error("transient sqlite busy"),
                  });
                }
                const found = threads.get(tid);
                if (!found) {
                  return yield* new ProjectionStore.ProjectionStoreThreadNotFoundError({
                    threadId: tid,
                  });
                }
                return {
                  thread: found,
                  messages: messagesByThread.get(tid) ?? [],
                  turnItems: itemsByThread.get(tid) ?? [],
                  runs: runsByThread.get(tid) ?? [],
                  runtimeRequests: [] as OrchestrationV2RuntimeRequest[],
                } as never;
              }),
          }),
          ServerSettings.layerTest({
            providerInstances: {
              [ProviderInstanceId.make("hermes")]: {
                driver: ProviderDriverKind.make("hermes"),
                enabled: true,
                environment: [{ name: "HERMES_HOME", value: env.kanbanHome, sensitive: false }],
              },
            },
          }),
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-hermes-kanban-audit-" }),
        );

        const testLayer = HermesKanbanService.layer.pipe(
          Layer.provide(baseDeps),
          Layer.provide(NodeServices.layer),
        );

        try {
          yield* Effect.gen(function* () {
            const service = yield* HermesKanbanService.HermesKanbanService;
            const reviewsDir = NodePath.join(env.intakeState, "reviews");
            NodeFS.mkdirSync(reviewsDir, { recursive: true });

            // 1. Shallow-exit & closeout dispatch failures must NOT mark bounce/closeout delivered.
            const askMsg = {
              id: MessageId.make("msg-dispatch-1"),
              threadId: threadDispatch,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "fix the sidebar hover state and add a regression test for desktop",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadDispatch)!.push(askMsg);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadDispatch,
              payload: askMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const shallowRun = {
              id: RunId.make("run-shallow-retry"),
              threadId: threadDispatch,
              ordinal: 1,
              userMessageId: askMsg.id,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadDispatch)!.push(shallowRun);
            itemsByThread.get(threadDispatch)!.push({
              id: TurnItemId.make("ti-shallow-1"),
              threadId: threadDispatch,
              runId: shallowRun.id,
              nodeId: NodeId.make("n-s1"),
              ordinal: 1,
              status: "completed",
              type: "assistant_message",
              text: "I checked the code and here is my plan to fix it.",
            } as unknown as OrchestrationV2TurnItem);

            failNextDispatch = true;
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadDispatch,
              payload: shallowRun,
            } as unknown as OrchestrationV2DomainEvent);
            expect(dispatched.length).toBe(0);

            // Production recovery: single completion event failed dispatch; next syncReviews drains it.
            yield* service.syncReviews;
            expect(dispatched.length).toBe(1);
            const shallowCmd = dispatched[0] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(shallowCmd.text).toContain("[Hermes Kanban shallow-exit check");
            expect(shallowCmd.commandId).toBe(
              `hermes-kanban:shallow-bounce:${threadDispatch}:${shallowRun.id}`,
            );
            expect(shallowCmd.messageId).toBe(shallowCmd.commandId);
            // Subsequent sweep must NOT duplicate the already-delivered bounce.
            yield* service.syncReviews;
            expect(dispatched.length).toBe(1);

            const shallowBounceMsgId = shallowCmd.messageId;
            const closeoutRun = {
              id: RunId.make("run-closeout-retry"),
              threadId: threadDispatch,
              ordinal: 2,
              userMessageId: shallowBounceMsgId,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadDispatch)!.push(closeoutRun);
            itemsByThread.get(threadDispatch)!.push({
              id: TurnItemId.make("ti-closeout-1"),
              threadId: threadDispatch,
              runId: closeoutRun.id,
              nodeId: NodeId.make("n-c1"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "apps/web/Sidebar.tsx",
            } as unknown as OrchestrationV2TurnItem);

            failNextDispatch = true;
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadDispatch,
              payload: closeoutRun,
            } as unknown as OrchestrationV2DomainEvent);
            expect(dispatched.length).toBe(1);

            // Single closeout completion event failed dispatch; next syncReviews drains it once.
            yield* service.syncReviews;
            expect(dispatched.length).toBe(2);
            const closeoutCmd = dispatched[1] as Extract<
              OrchestrationV2ServerCommand,
              { type: "message.dispatch" }
            >;
            expect(closeoutCmd.text).toContain("[Hermes Kanban contract closeout:");
            expect(closeoutCmd.commandId).toBe(closeoutCmd.messageId);
            yield* service.syncReviews;
            expect(dispatched.length).toBe(2);

            // 2. Cross-sweep review deduplication (receipt->event, event->receipt, and rapid Round 2).
            const seedAskCard = (tid: ThreadId, msgId: string, text: string) =>
              Effect.gen(function* () {
                const msg = {
                  id: MessageId.make(msgId),
                  threadId: tid,
                  role: "user",
                  createdBy: "user",
                  creationSource: "web",
                  text,
                  attachments: [],
                  streaming: false,
                } as unknown as OrchestrationV2ConversationMessage;
                messagesByThread.get(tid)!.push(msg);
                yield* service.handleEvent({
                  type: "message.updated",
                  threadId: tid,
                  payload: msg,
                } as unknown as OrchestrationV2DomainEvent);
                const db = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
                const row = db
                  .prepare("SELECT id FROM tasks WHERE idempotency_key = ?")
                  .get(`ask:t3:${tid}`) as { id: string };
                db.close();
                return row.id;
              });

            const cardReceiptFirst = yield* seedAskCard(
              threadReceiptFirst,
              "msg-rf-1",
              "fix receipt-first review deduplication across sweeps and verify",
            );
            const cardEventFirst = yield* seedAskCard(
              threadEventFirst,
              "msg-ef-1",
              "fix event-first review deduplication across sweeps and verify",
            );
            const cardTransient = yield* seedAskCard(
              threadTransientRead,
              "msg-tr-1",
              "fix transient projection store read error without escalating",
            );
            const cardBlockRetry = yield* seedAskCard(
              threadBlockRetry,
              "msg-br-1",
              "fix failed block escalation command when cli recovers",
            );
            threads.set(
              threadBlockRetry,
              makeThread(threadBlockRetry, {
                archivedAt: "2026-12-20T00:00:00.000Z" as unknown as null,
              }),
            );

            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardReceiptFirst}.json`),
              JSON.stringify({
                card: cardReceiptFirst,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870000,
                body_sha: "sha-rf-1",
                problems: ["missing coverage for cross-sweep"],
              }),
            );
            const dbSweep1 = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSweep1
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870000)",
              )
              .run(
                cardEventFirst,
                JSON.stringify({
                  reason: "event arrived first in sweep 1",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbSweep1.close();

            dispatched.length = 0;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(2);

            const dbSweep2 = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSweep2
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870010)",
              )
              .run(
                cardReceiptFirst,
                JSON.stringify({
                  reason: "late event for same review round",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbSweep2.close();
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardEventFirst}.json`),
              JSON.stringify({
                card: cardEventFirst,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870010,
                body_sha: "sha-ef-1",
                problems: ["late receipt for same review round"],
              }),
            );

            yield* service.syncReviews;
            expect(dispatched.length).toBe(2);

            const dbRound2 = new NodeSqlite.DatabaseSync(env.dbPath);
            dbRound2
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870030)",
              )
              .run(
                cardReceiptFirst,
                JSON.stringify({
                  reason: "rapid round 2 finding",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbRound2.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(3);
            expect(
              (dispatched[2] as Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>)
                .text,
            ).toContain("rapid round 2 finding");

            // 3. Transient ProjectionStoreReadError must NOT escalate to blocked.
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardTransient}.json`),
              JSON.stringify({
                card: cardTransient,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870100,
                body_sha: "sha-tr-1",
                problems: ["deliver after transient read error clears"],
              }),
            );
            failReadForThread = threadTransientRead;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(3);
            const dbCheckTr = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbCheckTr.prepare("SELECT status FROM tasks WHERE id = ?").get(cardTransient) as {
                  status: string;
                }
              ).status,
            ).toBe("ready");
            dbCheckTr.close();

            yield* service.syncReviews;
            expect(dispatched.length).toBe(4);
            expect(
              (dispatched[3] as Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>)
                .text,
            ).toContain("deliver after transient read error clears");

            // 4. Failed `hermes kanban block` CLI must NOT acknowledge escalation; next sweep retries.
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardBlockRetry}.json`),
              JSON.stringify({
                card: cardBlockRetry,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870200,
                body_sha: "sha-br-1",
                problems: ["archived thread escalation retry"],
              }),
            );
            setFakeHermesFailBlockEnv("1");
            yield* service.syncReviews;
            const dbCheckBlockFail = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbCheckBlockFail
                  .prepare("SELECT status FROM tasks WHERE id = ?")
                  .get(cardBlockRetry) as { status: string }
              ).status,
            ).toBe("ready");
            dbCheckBlockFail.close();

            setFakeHermesFailBlockEnv(undefined);
            yield* service.syncReviews;
            const dbCheckBlockOk = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (
                dbCheckBlockOk
                  .prepare("SELECT status FROM tasks WHERE id = ?")
                  .get(cardBlockRetry) as { status: string }
              ).status,
            ).toBe("blocked");
            dbCheckBlockOk.close();

            // 5. Distinct rapid review round (<120s) separated by `review_requested` MUST NOT merge
            //    with an earlier receipt-only failure that was never paired.
            const threadRapidResubmit = ThreadId.make("t-audit-rapid-resubmit");
            threads.set(threadRapidResubmit, makeThread(threadRapidResubmit));
            messagesByThread.set(threadRapidResubmit, []);
            itemsByThread.set(threadRapidResubmit, []);
            runsByThread.set(threadRapidResubmit, []);
            const cardRapidResubmit = yield* seedAskCard(
              threadRapidResubmit,
              "msg-rr-1",
              "fix rapid review round resubmission boundary detection and verify",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardRapidResubmit}.json`),
              JSON.stringify({
                card: cardRapidResubmit,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870300,
                body_sha: "sha-rr-round1",
                problems: ["round 1 receipt-only failure"],
              }),
            );
            const dispatchedBeforeRapid = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(dispatchedBeforeRapid + 1);
            expect(
              (
                dispatched.at(-1) as Extract<
                  OrchestrationV2ServerCommand,
                  { type: "message.dispatch" }
                >
              ).text,
            ).toContain("round 1 receipt-only failure");

            const dbRapid = new NodeSqlite.DatabaseSync(env.dbPath);
            dbRapid
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797870310)",
              )
              .run(cardRapidResubmit, JSON.stringify({ submitter: "t3", reviewer: "matt" }));
            dbRapid
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870325)",
              )
              .run(
                cardRapidResubmit,
                JSON.stringify({
                  reason: "round 2 native rejection within 120s",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbRapid.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(dispatchedBeforeRapid + 2);
            expect(
              (
                dispatched.at(-1) as Extract<
                  OrchestrationV2ServerCommand,
                  { type: "message.dispatch" }
                >
              ).text,
            ).toContain("round 2 native rejection within 120s");

            // 6. Observing card status="review" seals prior round's receipt even without a
            //    `review_requested` row so a rapid native rejection after re-review is still delivered.
            const threadReviewSeal = ThreadId.make("t-audit-review-seal");
            threads.set(threadReviewSeal, makeThread(threadReviewSeal));
            messagesByThread.set(threadReviewSeal, []);
            itemsByThread.set(threadReviewSeal, []);
            runsByThread.set(threadReviewSeal, []);
            const cardReviewSeal = yield* seedAskCard(
              threadReviewSeal,
              "msg-rs-1",
              "fix review status sealing across rapid rounds and verify",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardReviewSeal}.json`),
              JSON.stringify({
                card: cardReviewSeal,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870400,
                body_sha: "sha-rs-round1",
                problems: ["round 1 sealed by review status"],
              }),
            );
            const dispatchedBeforeSeal = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(dispatchedBeforeSeal + 1);

            const dbSealReview = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSealReview
              .prepare("UPDATE tasks SET status = 'review', assignee = 'matt' WHERE id = ?")
              .run(cardReviewSeal);
            dbSealReview.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(dispatchedBeforeSeal + 1);

            const dbSealReopen = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSealReopen
              .prepare("UPDATE tasks SET status = 'ready', assignee = 't3' WHERE id = ?")
              .run(cardReviewSeal);
            dbSealReopen
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870420)",
              )
              .run(
                cardReviewSeal,
                JSON.stringify({
                  reason: "round 2 rejection after review status seal",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbSealReopen.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(dispatchedBeforeSeal + 2);
            expect(
              (
                dispatched.at(-1) as Extract<
                  OrchestrationV2ServerCommand,
                  { type: "message.dispatch" }
                >
              ).text,
            ).toContain("round 2 rejection after review status seal");
          }).pipe(Effect.provide(testLayer));
        } finally {
          setFakeHermesFailBlockEnv(prevFailBlock);
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );

  it.live(
    "audit round 3 regressions: real receipt-store rotation/idempotency, bounded retry unblocking, follow-up/duplicate restart durability, authoritative review identity >120s & identical-second receipts, cross-sweep ambiguous event->receipt dedup, and pending retry revalidation",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);
        const restoreBounceFlags = setKanbanBounceFlags({});
        const stateDir = NodePath.join(env.root, "state-r3");
        NodeFS.mkdirSync(stateDir, { recursive: true });
        const reviewsDir = NodePath.join(env.intakeState, "reviews");
        NodeFS.mkdirSync(reviewsDir, { recursive: true });

        try {
          const threads = new Map<ThreadId, OrchestrationV2AppThread>();
          const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>();
          const itemsByThread = new Map<ThreadId, OrchestrationV2TurnItem[]>();
          const runsByThread = new Map<ThreadId, OrchestrationV2Run[]>();
          const dispatched: Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>[] =
            [];
          const dispatchAttempts: Array<{
            readonly commandId: string;
            readonly messageId: string;
          }> = [];

          // Per-commandId scripted dispatch behavior on top of the REAL SQLite CommandReceiptStoreV2.
          type ScriptedAction =
            | "reject_receipt_and_ambiguous"
            | "accept_receipt_and_ambiguous"
            | "confirmed_reject"
            | "ambiguous_no_receipt";
          const scriptedQueueByMessageId = new Map<string, ScriptedAction[]>();
          const alwaysConfirmedRejectForMessageId = new Set<string>();
          let recordMessageInProjection = true;

          const registerThread = (tid: ThreadId) => {
            threads.set(tid, makeThread(tid));
            messagesByThread.set(tid, []);
            itemsByThread.set(tid, []);
            runsByThread.set(tid, []);
          };

          const seedAskCard = (
            service: HermesKanbanService.HermesKanbanService["Service"],
            tid: ThreadId,
            msgId: string,
            text: string,
          ) =>
            Effect.gen(function* () {
              const askMsg = {
                id: MessageId.make(msgId),
                threadId: tid,
                role: "user",
                createdBy: "user",
                creationSource: "web",
                text,
                attachments: [],
                streaming: false,
              } as unknown as OrchestrationV2ConversationMessage;
              messagesByThread.get(tid)!.push(askMsg);
              yield* service.handleEvent({
                type: "message.updated",
                threadId: tid,
                payload: askMsg,
              } as unknown as OrchestrationV2DomainEvent);
              const db = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
              const row = db
                .prepare(
                  "SELECT id FROM tasks WHERE idempotency_key LIKE ? ORDER BY created_at DESC LIMIT 1",
                )
                .get(`ask:t3:${tid}%`) as { id: string };
              db.close();
              return row.id;
            });

          const buildRuntimeLayer = () => {
            const dbLayer = SqlitePersistence.layerMemory;
            const receiptLayer = CommandReceiptStore.layer.pipe(Layer.provide(dbLayer));
            const orchestratorLayer = Layer.effect(
              Orchestrator.OrchestratorV2,
              Effect.gen(function* () {
                const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
                let seq = 0;
                return {
                  dispatch: (command: OrchestrationV2ServerCommand) =>
                    Effect.gen(function* () {
                      if (command.type !== "message.dispatch") {
                        return { sequence: ++seq, storedEvents: [] };
                      }
                      dispatchAttempts.push({
                        commandId: command.commandId,
                        messageId: command.messageId,
                      });
                      const existing = yield* receipts.getByCommandId(command.commandId);
                      if (Option.isSome(existing)) {
                        if (existing.value.status === "rejected") {
                          return yield* new Orchestrator.OrchestratorCommandPreviouslyRejectedError(
                            {
                              commandId: command.commandId,
                              commandType: command.type,
                              detail: existing.value.error ?? "transient planning failure",
                            },
                          );
                        }
                        // Real Orchestrator idempotent replay of an accepted receipt:
                        return { sequence: existing.value.resultSequence, storedEvents: [] };
                      }

                      if (alwaysConfirmedRejectForMessageId.has(command.messageId)) {
                        return yield* new Orchestrator.OrchestratorCommandRejectedError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }

                      const queue = scriptedQueueByMessageId.get(command.messageId);
                      const action = queue?.shift();
                      if (action === "confirmed_reject") {
                        return yield* new Orchestrator.OrchestratorCommandRejectedError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }
                      if (action === "ambiguous_no_receipt") {
                        return yield* new Orchestrator.OrchestratorDispatchError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }
                      if (action === "reject_receipt_and_ambiguous") {
                        yield* receipts.upsert({
                          commandId: command.commandId,
                          threadId: command.threadId,
                          commandType: command.type,
                          acceptedAt: DateTime.makeUnsafe(1_797_870_000_000 + seq * 1_000),
                          resultSequence: seq,
                          status: "rejected",
                          error: "transient planner failure",
                        });
                        return yield* new Orchestrator.OrchestratorDispatchError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }
                      if (action === "accept_receipt_and_ambiguous") {
                        seq += 1;
                        yield* receipts.upsert({
                          commandId: command.commandId,
                          threadId: command.threadId,
                          commandType: command.type,
                          acceptedAt: DateTime.makeUnsafe(1_797_870_000_000 + seq * 1_000),
                          resultSequence: seq,
                          status: "accepted",
                          error: null,
                        });
                        dispatched.push(command);
                        // Intentionally omit adding to messagesByThread here to prove CommandReceiptStore
                        // deduplicates the stable commandId even before projection catches up.
                        return yield* new Orchestrator.OrchestratorDispatchError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }

                      seq += 1;
                      yield* receipts.upsert({
                        commandId: command.commandId,
                        threadId: command.threadId,
                        commandType: command.type,
                        acceptedAt: DateTime.makeUnsafe(1_797_870_000_000 + seq * 1_000),
                        resultSequence: seq,
                        status: "accepted",
                        error: null,
                      });
                      dispatched.push(command);
                      if (recordMessageInProjection) {
                        messagesByThread.get(command.threadId)?.push({
                          id: command.messageId,
                          threadId: command.threadId,
                          role: "user",
                          createdBy: "agent",
                          text: command.text,
                        } as unknown as OrchestrationV2ConversationMessage);
                      }
                      return { sequence: seq, storedEvents: [] };
                    }),
                  streamDomainEvents: Stream.empty,
                } as unknown as Orchestrator.OrchestratorV2Shape;
              }),
            ).pipe(Layer.provide(receiptLayer));

            return HermesKanbanService.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  orchestratorLayer,
                  Layer.mock(ProjectionStore.ProjectionStoreV2)({
                    findThread: (tid) => Effect.sync(() => threads.get(tid) ?? null),
                    getThreadRecords: (tid) =>
                      Effect.gen(function* () {
                        const found = threads.get(tid);
                        if (!found) {
                          return yield* new ProjectionStore.ProjectionStoreThreadNotFoundError({
                            threadId: tid,
                          });
                        }
                        return {
                          thread: found,
                          messages: messagesByThread.get(tid) ?? [],
                          turnItems: itemsByThread.get(tid) ?? [],
                          runs: runsByThread.get(tid) ?? [],
                          runtimeRequests: [] as ReadonlyArray<OrchestrationV2RuntimeRequest>,
                        } as never;
                      }),
                  }),
                  ServerSettings.layerTest({
                    providerInstances: {
                      [ProviderInstanceId.make("hermes")]: {
                        driver: ProviderDriverKind.make("hermes"),
                        enabled: true,
                        environment: [
                          { name: "HERMES_HOME", value: env.kanbanHome, sensitive: false },
                        ],
                      },
                    },
                  }),
                  ServerConfig.layerTest(env.root, stateDir),
                ),
              ),
              Layer.provide(NodeServices.layer),
            );
          };

          let threadPersistRestartCard = "";
          const threadPersistRestart = ThreadId.make("t-r3-persist-restart");
          yield* Effect.gen(function* () {
            const service = yield* HermesKanbanService.HermesKanbanService;

            // #2a: Real SQLite rejected receipt -> PreviouslyRejected -> immediate rotation to :r1 & delivery
            const tRejectRotate = ThreadId.make("t-r3-reject-rotate");
            registerThread(tRejectRotate);
            const cardRejectRotate = yield* seedAskCard(
              service,
              tRejectRotate,
              "msg-r3-rr",
              "implement real receipt store rotation when a previously rejected command replays",
            );
            const rrMsgId = `hermes-kanban:closeout:${tRejectRotate}:${cardRejectRotate}`;
            scriptedQueueByMessageId.set(rrMsgId, ["reject_receipt_and_ambiguous"]);
            const rrRun = {
              id: RunId.make("run-r3-rr"),
              threadId: tRejectRotate,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-rr"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tRejectRotate)!.push(rrRun);
            itemsByThread.get(tRejectRotate)!.push({
              id: TurnItemId.make("ti-r3-rr"),
              threadId: tRejectRotate,
              runId: rrRun.id,
              nodeId: NodeId.make("n-r3-rr"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/rr.ts",
            } as unknown as OrchestrationV2TurnItem);
            const beforeRR = dispatched.length;
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tRejectRotate,
              payload: rrRun,
            } as unknown as OrchestrationV2DomainEvent);
            expect(dispatched.length).toBe(beforeRR);
            // Single sweep must hit the real SQLite rejected receipt, rotate to :r1, and deliver!
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeRR + 1);
            expect(dispatched.at(-1)!.commandId).toBe(`${rrMsgId}:r1`);
            expect(dispatched.at(-1)!.messageId).toBe(rrMsgId);

            // #2b: Real SQLite accepted receipt + ambiguous transport failure -> idempotent replay with ZERO duplicate
            const tAcceptIdemp = ThreadId.make("t-r3-accept-idemp");
            registerThread(tAcceptIdemp);
            const cardAcceptIdemp = yield* seedAskCard(
              service,
              tAcceptIdemp,
              "msg-r3-ai",
              "fix stable command id handling for ambiguous dispatch so accepted receipt deduplicates",
            );
            const aiMsgId = `hermes-kanban:closeout:${tAcceptIdemp}:${cardAcceptIdemp}`;
            scriptedQueueByMessageId.set(aiMsgId, ["accept_receipt_and_ambiguous"]);
            const aiRun = {
              id: RunId.make("run-r3-ai"),
              threadId: tAcceptIdemp,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-ai"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tAcceptIdemp)!.push(aiRun);
            itemsByThread.get(tAcceptIdemp)!.push({
              id: TurnItemId.make("ti-r3-ai"),
              threadId: tAcceptIdemp,
              runId: aiRun.id,
              nodeId: NodeId.make("n-r3-ai"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/ai.ts",
            } as unknown as OrchestrationV2TurnItem);
            const beforeAI = dispatched.length;
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tAcceptIdemp,
              payload: aiRun,
            } as unknown as OrchestrationV2DomainEvent);
            // Server already accepted once (before ambiguous transport error)
            expect(dispatched.length).toBe(beforeAI + 1);
            // Replay in syncReviews must hit the real SQLite accepted receipt and NOT dispatch a second time
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeAI + 1);
            const aiCmds = dispatchAttempts
              .filter((a) => a.messageId === aiMsgId)
              .map((a) => a.commandId);
            expect(aiCmds).toEqual([aiMsgId, aiMsgId]);

            // #2c: Repeated confirmed rejections hit MAX_PENDING_BOUNCE_ATTEMPTS (5), drop, and unblock next queued bounce
            const tBounded = ThreadId.make("t-r3-bounded");
            registerThread(tBounded);
            const cardBounded1 = yield* seedAskCard(
              service,
              tBounded,
              "msg-r3-b1",
              "fix the first failing closeout bounce that will exceed retry cap",
            );
            const b1MsgId = `hermes-kanban:closeout:${tBounded}:${cardBounded1}`;
            alwaysConfirmedRejectForMessageId.add(b1MsgId);
            const b1Run = {
              id: RunId.make("run-r3-b1"),
              threadId: tBounded,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-b1"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tBounded)!.push(b1Run);
            itemsByThread.get(tBounded)!.push({
              id: TurnItemId.make("ti-r3-b1"),
              threadId: tBounded,
              runId: b1Run.id,
              nodeId: NodeId.make("n-r3-b1"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/b1.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tBounded,
              payload: b1Run,
            } as unknown as OrchestrationV2DomainEvent);

            // Now also queue a shallow bounce behind it on the same thread
            const b2Ask = {
              id: MessageId.make("msg-r3-b2"),
              threadId: tBounded,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "fix the second module whose shallow bounce sits behind wedged closeout",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(tBounded)!.push(b2Ask);
            const b2MsgId = `hermes-kanban:shallow-bounce:${tBounded}:run-r3-b2`;
            scriptedQueueByMessageId.set(b2MsgId, ["ambiguous_no_receipt"]);
            const b2Run = {
              id: RunId.make("run-r3-b2"),
              threadId: tBounded,
              ordinal: 2,
              userMessageId: b2Ask.id,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tBounded)!.push(b2Run);
            itemsByThread.get(tBounded)!.push({
              id: TurnItemId.make("ti-r3-b2"),
              threadId: tBounded,
              runId: b2Run.id,
              nodeId: NodeId.make("n-r3-b2"),
              ordinal: 1,
              status: "completed",
              type: "assistant_message",
              text: "Here is my plan. Would you like me to proceed with implementing this?",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tBounded,
              payload: b2Run,
            } as unknown as OrchestrationV2DomainEvent);

            const beforeBoundedSweeps = dispatched.length;
            for (let i = 0; i < 6; i += 1) {
              yield* service.syncReviews;
            }
            // Wedged b1 dropped at cap (5 attempts) and b2 delivered cleanly!
            expect(dispatched.length).toBe(beforeBoundedSweeps + 1);
            expect(dispatched.at(-1)!.messageId).toBe(b2MsgId);
            alwaysConfirmedRejectForMessageId.delete(b1MsgId);

            // #4a: Authoritative round identity >120s apart (both via review_requested submission ID AND matching run_id)
            const tSubOver120 = ThreadId.make("t-r3-sub-over120");
            registerThread(tSubOver120);
            const cardSubOver120 = yield* seedAskCard(
              service,
              tSubOver120,
              "msg-r3-s120",
              "fix deduplication of receipt and native rejection >120s apart via submission id",
            );
            const dbS120 = new NodeSqlite.DatabaseSync(env.dbPath);
            dbS120
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797870000)",
              )
              .run(cardSubOver120, JSON.stringify({ submitter: "t3", reviewer: "matt" }));
            dbS120.close();
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSubOver120}.json`),
              JSON.stringify({
                card: cardSubOver120,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797870005,
                body_sha: "sha-sub-120",
                problems: ["submission id match over 120s"],
              }),
            );
            const beforeSub120 = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSub120 + 1);
            // 255 seconds later (>120s), native event arrives for the exact same review_requested submission!
            const dbS120Late = new NodeSqlite.DatabaseSync(env.dbPath);
            dbS120Late
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797870260)",
              )
              .run(
                cardSubOver120,
                JSON.stringify({
                  reason: "submission id match over 120s",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbS120Late.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSub120 + 1);

            // #4a-ii: Matching run_id >120s apart even with NO review_requested event
            const tRunOver120 = ThreadId.make("t-r3-run-over120");
            registerThread(tRunOver120);
            const cardRunOver120 = yield* seedAskCard(
              service,
              tRunOver120,
              "msg-r3-r120",
              "fix deduplication of receipt and native rejection >120s apart via matching run id",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardRunOver120}.json`),
              JSON.stringify({
                card: cardRunOver120,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                run_id: "rev-run-999",
                at: 1797871000,
                body_sha: "sha-run-120",
                problems: ["run id match over 120s"],
              }),
            );
            const beforeRun120 = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeRun120 + 1);
            const dbR120Late = new NodeSqlite.DatabaseSync(env.dbPath);
            dbR120Late
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797871300)",
              )
              .run(
                cardRunOver120,
                JSON.stringify({
                  reason: "run id match over 120s",
                  implementer: "t3",
                  reviewer: "matt",
                  run_id: "rev-run-999",
                  status: "ready",
                }),
              );
            dbR120Late.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeRun120 + 1);

            // #4b: Distinct FAIL receipts at IDENTICAL second with different run_id/problems get distinct IDs & BOTH bounce
            const tSameSec = ThreadId.make("t-r3-same-sec");
            registerThread(tSameSec);
            const cardSameSec = yield* seedAskCard(
              service,
              tSameSec,
              "msg-r3-ss",
              "fix delivery of two distinct fail receipts recorded within the exact same second",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSameSec}.json`),
              JSON.stringify({
                card: cardSameSec,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                run_id: "rev-same-sec-1",
                at: 1797870900,
                body_sha: "sha-ss-1",
                problems: ["first problem at exact second"],
              }),
            );
            const beforeSameSec = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSameSec + 1);
            const firstSameSecCmdId = dispatched.at(-1)!.commandId;

            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSameSec}.json`),
              JSON.stringify({
                card: cardSameSec,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                run_id: "rev-same-sec-2",
                at: 1797870900,
                body_sha: "sha-ss-2",
                problems: ["second distinct problem at identical second"],
              }),
            );
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSameSec + 2);
            const secondSameSecCmdId = dispatched.at(-1)!.commandId;
            expect(secondSameSecCmdId).not.toBe(firstSameSecCmdId);

            // #4c: Cross-sweep ambiguous native event dispatch followed by late receipt preserves stable commandId (ZERO dup)
            const tAmbigCross = ThreadId.make("t-r3-ambig-cross");
            registerThread(tAmbigCross);
            const cardAmbigCross = yield* seedAskCard(
              service,
              tAmbigCross,
              "msg-r3-ac",
              "fix double delivery when event dispatch is ambiguous and matching receipt arrives next sweep",
            );
            const dbAc = new NodeSqlite.DatabaseSync(env.dbPath);
            dbAc
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797872000)",
              )
              .run(cardAmbigCross, JSON.stringify({ submitter: "t3", reviewer: "matt" }));
            const evRes = dbAc
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797872010)",
              )
              .run(
                cardAmbigCross,
                JSON.stringify({
                  reason: "ambiguous event first then receipt",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbAc.close();
            const acEventMsgId = `hermes-kanban:review-fail:${cardAmbigCross}:default:e-${String(evRes.lastInsertRowid)}`;
            scriptedQueueByMessageId.set(acEventMsgId, ["accept_receipt_and_ambiguous"]);
            const beforeAc = dispatched.length;
            yield* service.syncReviews;
            // Accepted once on server despite ambiguous transport failure
            expect(dispatched.length).toBe(beforeAc + 1);

            // Before next sweep, matching receipt also lands on disk
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardAmbigCross}.json`),
              JSON.stringify({
                card: cardAmbigCross,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797872008,
                body_sha: "sha-ac-1",
                problems: ["ambiguous event first then receipt"],
              }),
            );
            yield* service.syncReviews;
            // Must replay in-flight e-<id> commandId, hit accepted receipt, acknowledge BOTH, and NOT double-send!
            expect(dispatched.length).toBe(beforeAc + 1);

            // #7: Pending retry revalidation (shallow: archived/reassigned/disabled; closeout: disabled/verified/rolled_back)
            // #7a: Shallow bounce dropped when card becomes done
            const tShallowDone = ThreadId.make("t-r3-shallow-done");
            registerThread(tShallowDone);
            const cardShallowDone = yield* seedAskCard(
              service,
              tShallowDone,
              "msg-r3-sd",
              "fix pending shallow retry when card is already done and verify",
            );
            const sdMsgId = `hermes-kanban:shallow-bounce:${tShallowDone}:run-r3-sd`;
            scriptedQueueByMessageId.set(sdMsgId, ["ambiguous_no_receipt"]);
            const sdRun = {
              id: RunId.make("run-r3-sd"),
              threadId: tShallowDone,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-sd"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tShallowDone)!.push(sdRun);
            itemsByThread.get(tShallowDone)!.push({
              id: TurnItemId.make("ti-r3-sd"),
              threadId: tShallowDone,
              runId: sdRun.id,
              nodeId: NodeId.make("n-r3-sd"),
              ordinal: 1,
              status: "completed",
              type: "assistant_message",
              text: "Here is my plan. Would you like me to proceed with implementing this?",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tShallowDone,
              payload: sdRun,
            } as unknown as OrchestrationV2DomainEvent);
            const dbSd = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSd.prepare("UPDATE tasks SET status = 'done' WHERE id = ?").run(cardShallowDone);
            dbSd.close();
            const beforeSd = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSd);

            // #7b: Shallow bounce dropped when T3_HERMES_KANBAN_SHALLOW_BOUNCE=off
            const tShallowOff = ThreadId.make("t-r3-shallow-off");
            registerThread(tShallowOff);
            yield* seedAskCard(
              service,
              tShallowOff,
              "msg-r3-so",
              "fix pending shallow retry when feature flag is turned off and verify",
            );
            const soMsgId = `hermes-kanban:shallow-bounce:${tShallowOff}:run-r3-so`;
            scriptedQueueByMessageId.set(soMsgId, ["ambiguous_no_receipt"]);
            const soRun = {
              id: RunId.make("run-r3-so"),
              threadId: tShallowOff,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-so"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tShallowOff)!.push(soRun);
            itemsByThread.get(tShallowOff)!.push({
              id: TurnItemId.make("ti-r3-so"),
              threadId: tShallowOff,
              runId: soRun.id,
              nodeId: NodeId.make("n-r3-so"),
              ordinal: 1,
              status: "completed",
              type: "assistant_message",
              text: "Here is my plan. Would you like me to proceed with implementing this?",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tShallowOff,
              payload: soRun,
            } as unknown as OrchestrationV2DomainEvent);
            const restoreShallowFlag = setKanbanBounceFlags({ shallow: "off" });
            const beforeSo = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeSo);
            restoreShallowFlag();

            // #7c: Closeout bounce dropped when T3_HERMES_KANBAN_CLOSEOUT_BOUNCE=off, when verified, or when originRun rolled_back
            const tCloseoutChecks = ThreadId.make("t-r3-closeout-reval");
            registerThread(tCloseoutChecks);
            const cardCoReval = yield* seedAskCard(
              service,
              tCloseoutChecks,
              "msg-r3-cr",
              "fix pending closeout retry drop when origin run is rolled back",
            );
            const crMsgId = `hermes-kanban:closeout:${tCloseoutChecks}:${cardCoReval}`;
            scriptedQueueByMessageId.set(crMsgId, ["ambiguous_no_receipt"]);
            const crRun = {
              id: RunId.make("run-r3-cr"),
              threadId: tCloseoutChecks,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-cr"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tCloseoutChecks)!.push(crRun);
            itemsByThread.get(tCloseoutChecks)!.push({
              id: TurnItemId.make("ti-r3-cr"),
              threadId: tCloseoutChecks,
              runId: crRun.id,
              nodeId: NodeId.make("n-r3-cr"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/cr.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tCloseoutChecks,
              payload: crRun,
            } as unknown as OrchestrationV2DomainEvent);
            runsByThread.set(tCloseoutChecks, [
              { ...crRun, status: "rolled_back" } as OrchestrationV2Run,
            ]);
            const beforeCr = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeCr);

            // #7d: Closeout bounce dropped when T3_HERMES_KANBAN_CLOSEOUT_BOUNCE=off
            const tCoOff = ThreadId.make("t-r3-closeout-off");
            registerThread(tCoOff);
            const cardCoOff = yield* seedAskCard(
              service,
              tCoOff,
              "msg-r3-co",
              "fix pending closeout retry drop when closeout bounce flag is turned off",
            );
            const coMsgId = `hermes-kanban:closeout:${tCoOff}:${cardCoOff}`;
            scriptedQueueByMessageId.set(coMsgId, ["ambiguous_no_receipt"]);
            const coRun = {
              id: RunId.make("run-r3-co"),
              threadId: tCoOff,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-co"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tCoOff)!.push(coRun);
            itemsByThread.get(tCoOff)!.push({
              id: TurnItemId.make("ti-r3-co"),
              threadId: tCoOff,
              runId: coRun.id,
              nodeId: NodeId.make("n-r3-co"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/co.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tCoOff,
              payload: coRun,
            } as unknown as OrchestrationV2DomainEvent);
            const restoreCloseoutFlag = setKanbanBounceFlags({ closeout: "off" });
            const beforeCoOff = dispatched.length;
            yield* service.syncReviews;
            expect(dispatched.length).toBe(beforeCoOff);
            restoreCloseoutFlag();

            // #3 Setup (before simulated restart): queue failed closeout AND persist reviewSubmissionByKey,
            // then ingest BOTH a duplicate ask AND a brand-new follow-up ask on the same thread!
            registerThread(threadPersistRestart);
            threadPersistRestartCard = yield* seedAskCard(
              service,
              threadPersistRestart,
              "msg-r3-pr-1",
              "fix and preserve pending closeout and review submission boundaries across follow-ups and restart",
            );
            // Record a review_requested + receipt FAIL so reviewSubmissionByKey is persisted on this thread
            const dbPr = new NodeSqlite.DatabaseSync(env.dbPath);
            dbPr
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797873000)",
              )
              .run(threadPersistRestartCard, JSON.stringify({ submitter: "t3", reviewer: "matt" }));
            dbPr.close();
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${threadPersistRestartCard}.json`),
              JSON.stringify({
                card: threadPersistRestartCard,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797873005,
                body_sha: "sha-pr-1",
                problems: ["initial failure before follow-up and restart"],
              }),
            );
            yield* service.syncReviews;

            // Now fail a closeout dispatch so pendingBounces is persisted on this thread
            const prCloseoutMsgId = `hermes-kanban:closeout:${threadPersistRestart}:${threadPersistRestartCard}`;
            scriptedQueueByMessageId.set(prCloseoutMsgId, ["ambiguous_no_receipt"]);
            const prRun = {
              id: RunId.make("run-r3-pr"),
              threadId: threadPersistRestart,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r3-pr-1"),
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(threadPersistRestart)!.push(prRun);
            itemsByThread.get(threadPersistRestart)!.push({
              id: TurnItemId.make("ti-r3-pr"),
              threadId: threadPersistRestart,
              runId: prRun.id,
              nodeId: NodeId.make("n-r3-pr"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              fileName: "src/pr.ts",
            } as unknown as OrchestrationV2TurnItem);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadPersistRestart,
              payload: prRun,
            } as unknown as OrchestrationV2DomainEvent);

            // Hit BOTH record-reconstruction paths BEFORE any retry sweep:
            // (a) duplicate ask on the same thread
            const dupAskMsg = {
              id: MessageId.make("msg-r3-pr-dup"),
              threadId: threadPersistRestart,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "fix and preserve pending closeout and review submission boundaries across follow-ups and restart",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadPersistRestart)!.push(dupAskMsg);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadPersistRestart,
              payload: dupAskMsg,
            } as unknown as OrchestrationV2DomainEvent);

            // (b) brand-new follow-up ask creating a second card on the same thread
            const followUpAskMsg = {
              id: MessageId.make("msg-r3-pr-follow"),
              threadId: threadPersistRestart,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "also ship a completely separate follow-up metric dashboard with live export and verify it",
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(threadPersistRestart)!.push(followUpAskMsg);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: threadPersistRestart,
              payload: followUpAskMsg,
            } as unknown as OrchestrationV2DomainEvent);
          }).pipe(Effect.provide(buildRuntimeLayer()));

          yield* Effect.gen(function* () {
            const restartedService = yield* HermesKanbanService.HermesKanbanService;
            // Insert a late-arriving native changes_requested event (>120s after the Phase-1 receipt,
            // same review_requested submission) to prove reviewSubmissionByKey survived follow-up + restart!
            const dbPrLate = new NodeSqlite.DatabaseSync(env.dbPath);
            dbPrLate
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797873260)",
              )
              .run(
                threadPersistRestartCard,
                JSON.stringify({
                  reason: "initial failure before follow-up and restart",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbPrLate.close();

            const beforeRestartSweep = dispatched.length;
            yield* restartedService.syncReviews;
            // Preserved pending closeout MUST deliver after restart!
            expect(dispatched.length).toBe(beforeRestartSweep + 1);
            expect(dispatched.at(-1)!.messageId).toBe(
              `hermes-kanban:closeout:${threadPersistRestart}:${threadPersistRestartCard}`,
            );

            // Second sweep MUST NOT bounce the late-arriving counterpart because reviewSubmissionByKey survived!
            yield* restartedService.syncReviews;
            expect(dispatched.length).toBe(beforeRestartSweep + 1);
          }).pipe(Effect.provide(buildRuntimeLayer()));
        } finally {
          restoreBounceFlags();
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );

  it.live(
    "Round-4 regression suite: distinct submission IDs, v1 upgrade migration, per-card budgets, strict thread ownership, bounded escalation, superseded/rolled-back rounds, active-run busy checks, and unavailable board preservation",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);
        const prevFailBlock = setFakeHermesFailBlockEnv(undefined);
        const restoreBounceFlags = setKanbanBounceFlags({ shallow: "on", closeout: "on" });
        const stateDir = NodePath.join(env.root, "state-r4");
        const bridgeStateDir = NodePath.join(stateDir, "userdata");
        const bridgeStatePath = NodePath.join(bridgeStateDir, "hermes-kanban-bridge.json");
        NodeFS.mkdirSync(bridgeStateDir, { recursive: true });
        const reviewsDir = NodePath.join(env.intakeState, "reviews");
        NodeFS.mkdirSync(reviewsDir, { recursive: true });

        const threads = new Map<ThreadId, OrchestrationV2AppThread>();
        const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>();
        const itemsByThread = new Map<ThreadId, OrchestrationV2TurnItem[]>();
        const runsByThread = new Map<ThreadId, OrchestrationV2Run[]>();
        const dispatched: Array<
          Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>
        > = [];
        const dispatchAttempts: Array<{
          readonly commandId: string;
          readonly messageId: string;
        }> = [];
        const scriptedQueueByMessageId = new Map<
          string,
          Array<"confirmed_reject" | "ambiguous_no_receipt" | "accept_receipt_and_ambiguous">
        >();
        const alwaysConfirmedRejectForPrefix = new Set<string>();

        const registerThread = (tid: ThreadId) => {
          threads.set(
            tid,
            makeThread(tid, {
              projectId: ProjectId.make("p-r4"),
              title: `Thread ${tid}`,
            }),
          );
          messagesByThread.set(tid, []);
          itemsByThread.set(tid, []);
          runsByThread.set(tid, []);
        };

        const seedAskCard = (
          service: HermesKanbanService.HermesKanbanService["Service"],
          tid: ThreadId,
          msgId: string,
          text: string,
        ) =>
          Effect.gen(function* () {
            const msg = {
              id: MessageId.make(msgId),
              threadId: tid,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text,
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(tid)!.push(msg);
            yield* service.handleEvent({
              type: "message.updated",
              threadId: tid,
              payload: msg,
            } as unknown as OrchestrationV2DomainEvent);
            const db = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const row = db
              .prepare(
                "SELECT id FROM tasks WHERE idempotency_key LIKE ? ORDER BY created_at DESC LIMIT 1",
              )
              .get(`ask:t3:${tid}%`) as { id: string };
            db.close();
            return row.id;
          });

        const buildRuntimeLayer = () => {
          const dbLayer = SqlitePersistence.layerMemory;
          const receiptLayer = CommandReceiptStore.layer.pipe(Layer.provide(dbLayer));
          const orchestratorLayer = Layer.effect(
            Orchestrator.OrchestratorV2,
            Effect.gen(function* () {
              const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
              let seq = 0;
              return {
                dispatch: (command: OrchestrationV2ServerCommand) =>
                  Effect.gen(function* () {
                    if (command.type !== "message.dispatch") {
                      return { sequence: ++seq, storedEvents: [] };
                    }
                    dispatchAttempts.push({
                      commandId: command.commandId,
                      messageId: command.messageId,
                    });
                    const existing = yield* receipts.getByCommandId(command.commandId);
                    if (Option.isSome(existing)) {
                      if (existing.value.status === "rejected") {
                        return yield* new Orchestrator.OrchestratorCommandPreviouslyRejectedError({
                          commandId: command.commandId,
                          commandType: command.type,
                          detail: existing.value.error ?? "transient planning failure",
                        });
                      }
                      return { sequence: existing.value.resultSequence, storedEvents: [] };
                    }
                    for (const prefix of alwaysConfirmedRejectForPrefix) {
                      if (command.messageId.startsWith(prefix)) {
                        return yield* new Orchestrator.OrchestratorCommandRejectedError({
                          commandId: command.commandId,
                          commandType: command.type,
                        });
                      }
                    }
                    const queue = scriptedQueueByMessageId.get(command.messageId);
                    const action = queue?.shift();
                    if (action === "confirmed_reject") {
                      return yield* new Orchestrator.OrchestratorCommandRejectedError({
                        commandId: command.commandId,
                        commandType: command.type,
                      });
                    }
                    if (action === "ambiguous_no_receipt") {
                      return yield* new Orchestrator.OrchestratorDispatchError({
                        commandId: command.commandId,
                        commandType: command.type,
                      });
                    }
                    if (action === "accept_receipt_and_ambiguous") {
                      seq += 1;
                      yield* receipts.upsert({
                        commandId: command.commandId,
                        threadId: command.threadId,
                        commandType: command.type,
                        acceptedAt: DateTime.makeUnsafe(1_797_870_000_000 + seq * 1_000),
                        resultSequence: seq,
                        status: "accepted",
                        error: null,
                      });
                      dispatched.push(command);
                      return yield* new Orchestrator.OrchestratorDispatchError({
                        commandId: command.commandId,
                        commandType: command.type,
                      });
                    }
                    seq += 1;
                    yield* receipts.upsert({
                      commandId: command.commandId,
                      threadId: command.threadId,
                      commandType: command.type,
                      acceptedAt: DateTime.makeUnsafe(1_797_870_000_000 + seq * 1_000),
                      resultSequence: seq,
                      status: "accepted",
                      error: null,
                    });
                    dispatched.push(command);
                    messagesByThread.get(command.threadId)?.push({
                      id: command.messageId,
                      threadId: command.threadId,
                      role: "user",
                      createdBy: "agent",
                      text: command.text,
                    } as unknown as OrchestrationV2ConversationMessage);
                    return { sequence: seq, storedEvents: [] };
                  }),
                streamDomainEvents: Stream.empty,
              } as unknown as Orchestrator.OrchestratorV2Shape;
            }),
          ).pipe(Layer.provide(receiptLayer));

          return HermesKanbanService.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                orchestratorLayer,
                Layer.mock(ProjectionStore.ProjectionStoreV2)({
                  findThread: (tid) => Effect.sync(() => threads.get(tid) ?? null),
                  getThreadRecords: (tid) =>
                    Effect.gen(function* () {
                      const found = threads.get(tid);
                      if (!found) {
                        return yield* new ProjectionStore.ProjectionStoreThreadNotFoundError({
                          threadId: tid,
                        });
                      }
                      return {
                        thread: found,
                        messages: messagesByThread.get(tid) ?? [],
                        turnItems: itemsByThread.get(tid) ?? [],
                        runs: runsByThread.get(tid) ?? [],
                        runtimeRequests: [] as ReadonlyArray<OrchestrationV2RuntimeRequest>,
                      } as never;
                    }),
                }),
                ServerSettings.layerTest({
                  providerInstances: {
                    [ProviderInstanceId.make("hermes")]: {
                      driver: ProviderDriverKind.make("hermes"),
                      enabled: true,
                      environment: [
                        { name: "HERMES_HOME", value: env.kanbanHome, sensitive: false },
                      ],
                    },
                  },
                }),
                ServerConfig.layerTest(env.root, stateDir),
              ),
            ),
            Layer.provide(NodeServices.layer),
          );
        };

        try {
          // Pre-seed v1 legacy persisted bridge state for P1 #5 (upgrade migration) and P1 #6 (legacy scalar budget)
          const tUpgradeSame = ThreadId.make("t-r4-upgrade-same");
          const tUpgradeDistinct = ThreadId.make("t-r4-upgrade-distinct");
          const tLegacyBudget = ThreadId.make("t-r4-legacy-budget");
          const tReassignOld = ThreadId.make("t-r4-reassign-old");
          const tReassignNew = ThreadId.make("t-r4-reassign-new");
          const tNullKey = ThreadId.make("t-r4-null-key");
          for (const tid of [
            tUpgradeSame,
            tUpgradeDistinct,
            tLegacyBudget,
            tReassignOld,
            tReassignNew,
            tNullKey,
          ]) {
            registerThread(tid);
          }

          const dbSeed = new NodeSqlite.DatabaseSync(env.dbPath);
          const insertCard = (id: string, key: string | null, quote: string, createdAt: number) => {
            const body = renderAskCardBody(
              quote,
              {
                threadId: key?.replace("ask:t3:", "") ?? "none",
                messageId: `m-${id}`,
                platform: "web",
                key: key ?? "none",
                tsMs: createdAt * 1000,
              },
              buildAskContract(quote, id),
            );
            dbSeed
              .prepare(
                "INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at, started_at, completed_at) VALUES (?, 'ready', 't3', ?, NULL, NULL, ?, ?, 5, ?, NULL, NULL)",
              )
              .run(id, key, `ask: ${quote}`, body, createdAt);
          };

          insertCard("t_upgsame1", `ask:t3:${tUpgradeSame}`, "upgrade without replay", 1797874000);
          insertCard(
            "t_upgdist1",
            `ask:t3:${tUpgradeDistinct}`,
            "upgrade without suppressing distinct same-second receipt",
            1797874001,
          );
          insertCard(
            "t_budcarda",
            `ask:t3:${tLegacyBudget}`,
            "card A with exhausted budget",
            1797874002,
          );
          // Reassigned card: originally persisted on tReassignOld, now owned by tReassignNew in SQLite
          insertCard(
            "t_reassgn1",
            `ask:t3:${tReassignNew}`,
            "reassigned card must never bounce old thread",
            1797874003,
          );
          // Card with NULL idempotency_key: must NEVER dispatch via fallback
          insertCard("t_nullkey1", null, "unowned card with null key", 1797874004);
          dbSeed.close();

          // Legacy projected messages for upgrade tests (#5a and #5b)
          messagesByThread.get(tUpgradeSame)!.push({
            id: MessageId.make("hermes-kanban:review-fail:t_upgsame1:r-1797874100"),
            threadId: tUpgradeSame,
            role: "user",
            createdBy: "agent",
            text: "[Hermes Kanban review FAIL: t_upgsame1 by matt]\nIndependent verification failed on these contract items:\n- legacy delivered problem\n",
          } as unknown as OrchestrationV2ConversationMessage);
          messagesByThread.get(tUpgradeDistinct)!.push({
            id: MessageId.make("hermes-kanban:review-fail:t_upgdist1:r-1797874200"),
            threadId: tUpgradeDistinct,
            role: "user",
            createdBy: "agent",
            text: "[Hermes Kanban review FAIL: t_upgdist1 by matt]\nIndependent verification failed on these contract items:\n- first legacy problem\n",
          } as unknown as OrchestrationV2ConversationMessage);

          // Write v1 bridge state to disk BEFORE starting the service
          NodeFS.writeFileSync(
            bridgeStatePath,
            JSON.stringify({
              version: 1,
              threads: {
                [tUpgradeSame]: {
                  cardId: "t_upgsame1",
                  board: "default",
                  idempotencyKey: `ask:t3:${tUpgradeSame}`,
                  lastAskText: "upgrade without replay",
                  lastAskAtMs: 1797874000000,
                  ingestedMessageIds: ["m-t_upgsame1"],
                  shallowBouncedMessageIds: [],
                  deliveredReviewReceipts: ["receipt:t_upgsame1:1797874100:sha-upg-1"],
                  reviewBounceCount: 1,
                },
                [tUpgradeDistinct]: {
                  cardId: "t_upgdist1",
                  board: "default",
                  idempotencyKey: `ask:t3:${tUpgradeDistinct}`,
                  lastAskText: "upgrade without suppressing distinct same-second receipt",
                  lastAskAtMs: 1797874001000,
                  ingestedMessageIds: ["m-t_upgdist1"],
                  shallowBouncedMessageIds: [],
                  deliveredReviewReceipts: ["receipt:t_upgdist1:1797874200:sha-upg-2"],
                  reviewBounceCount: 1,
                },
                [tLegacyBudget]: {
                  cardId: "t_budcarda",
                  board: "default",
                  idempotencyKey: `ask:t3:${tLegacyBudget}`,
                  lastAskText: "card A with exhausted budget",
                  lastAskAtMs: 1797874002000,
                  ingestedMessageIds: ["m-t_budcarda"],
                  shallowBouncedMessageIds: [],
                  deliveredReviewReceipts: [],
                  reviewBounceCount: 2,
                },
                [tReassignOld]: {
                  cardId: "t_reassgn1",
                  board: "default",
                  idempotencyKey: `ask:t3:${tReassignOld}`,
                  lastAskText: "reassigned card must never bounce old thread",
                  lastAskAtMs: 1797874003000,
                  ingestedMessageIds: ["m-t_reassgn1"],
                  shallowBouncedMessageIds: [],
                  deliveredReviewReceipts: [],
                  reviewBounceCount: 0,
                },
                [tNullKey]: {
                  cardId: "t_nullkey1",
                  board: "default",
                  idempotencyKey: `ask:t3:${tNullKey}`,
                  lastAskText: "unowned card with null key",
                  lastAskAtMs: 1797874004000,
                  ingestedMessageIds: ["m-t_nullkey1"],
                  shallowBouncedMessageIds: [],
                  deliveredReviewReceipts: [],
                  reviewBounceCount: 0,
                },
              },
            }),
          );

          // Write receipts for #5a (unchanged), #5b (distinct same-second), #7 (reassigned + null-key)
          NodeFS.writeFileSync(
            NodePath.join(reviewsDir, "t_upgsame1.json"),
            JSON.stringify({
              card: "t_upgsame1",
              board: "default",
              verdict: "fail",
              reviewer: "matt",
              owner: "t3",
              at: 1797874100,
              body_sha: "sha-upg-1",
              problems: ["legacy delivered problem"],
            }),
          );
          NodeFS.writeFileSync(
            NodePath.join(reviewsDir, "t_upgdist1.json"),
            JSON.stringify({
              card: "t_upgdist1",
              board: "default",
              verdict: "fail",
              reviewer: "matt",
              owner: "t3",
              at: 1797874200,
              body_sha: "sha-upg-2",
              problems: ["second distinct problem at same second"],
            }),
          );
          NodeFS.writeFileSync(
            NodePath.join(reviewsDir, "t_reassgn1.json"),
            JSON.stringify({
              card: "t_reassgn1",
              board: "default",
              verdict: "fail",
              reviewer: "matt",
              owner: "t3",
              at: 1797874300,
              body_sha: "sha-reas",
              problems: ["must route only to new owner thread"],
            }),
          );
          NodeFS.writeFileSync(
            NodePath.join(reviewsDir, "t_nullkey1.json"),
            JSON.stringify({
              card: "t_nullkey1",
              board: "default",
              verdict: "fail",
              reviewer: "matt",
              owner: "t3",
              at: 1797874305,
              body_sha: "sha-null",
              problems: ["must never bounce thread when idempotency_key is null"],
            }),
          );

          yield* Effect.gen(function* () {
            const service = yield* HermesKanbanService.HermesKanbanService;

            // Sweep 1 verifies #5a (no replay), #5b (distinct same-second delivers), #7 (reassigned -> ONLY tReassignNew; null-key -> nobody)
            yield* service.syncReviews;

            expect(dispatched.filter((c) => c.threadId === tUpgradeSame)).toHaveLength(0);
            expect(dispatched.filter((c) => c.threadId === tUpgradeDistinct)).toHaveLength(1);
            expect(dispatched.filter((c) => c.threadId === tReassignOld)).toHaveLength(0);
            expect(dispatched.filter((c) => c.threadId === tReassignNew)).toHaveLength(1);
            expect(dispatched.filter((c) => c.threadId === tNullKey)).toHaveLength(0);

            const persistedAfterUpgrade = JSON.parse(
              NodeFS.readFileSync(bridgeStatePath, "utf8"),
            ) as { version: number; threads: Record<string, { reviewBounceCount: number }> };
            expect(persistedAfterUpgrade.version).toBe(2);
            expect(persistedAfterUpgrade.threads[tUpgradeSame]?.reviewBounceCount).toBe(1);

            // #6: Follow-up card B on tLegacyBudget must NOT inherit card A's exhausted scalar budget of 2
            const cardB = yield* seedAskCard(
              service,
              tLegacyBudget,
              "msg-r4-card-b",
              "implement a brand new follow-up feature card B and verify it works end to end",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardB}.json`),
              JSON.stringify({
                card: cardB,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797874400,
                body_sha: "sha-cardb",
                problems: ["first failure on card B"],
              }),
            );
            yield* service.syncReviews;
            // Card B MUST bounce (NOT escalate immediately!)
            expect(
              dispatched.filter((c) => c.threadId === tLegacyBudget && c.text.includes(cardB)),
            ).toHaveLength(1);
            // Meanwhile card A's next failure MUST still escalate because its migrated count is 2!
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, "t_budcarda.json"),
              JSON.stringify({
                card: "t_budcarda",
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797874410,
                body_sha: "sha-carda-esc",
                problems: ["third failure on card A"],
              }),
            );
            yield* service.syncReviews;
            expect(
              dispatched.filter(
                (c) => c.threadId === tLegacyBudget && c.text.includes("t_budcarda"),
              ),
            ).toHaveLength(0);
            const dbBudgetCheck = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const cardARow = dbBudgetCheck
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get("t_budcarda") as { status: string };
            const cardBRow = dbBudgetCheck
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(cardB) as { status: string };
            dbBudgetCheck.close();
            expect(cardARow.status).toBe("blocked");
            expect(cardBRow.status).toBe("ready");

            // #4a: Same-second receipts with identical run_id/body_sha/problems but DIFFERENT submission_id -> BOTH deliver with distinct IDs
            const tSubDistinct = ThreadId.make("t-r4-sub-distinct");
            registerThread(tSubDistinct);
            const cardSubDist = yield* seedAskCard(
              service,
              tSubDistinct,
              "msg-r4-sd",
              "fix same-second receipt identity when run_id matches but submission_id differs",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSubDist}.json`),
              JSON.stringify({
                card: cardSubDist,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                submission_id: "sub-alpha",
                run_id: "run-identical",
                at: 1797874500,
                body_sha: "sha-identical",
                problems: ["same failure text"],
              }),
            );
            yield* service.syncReviews;
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSubDist}.json`),
              JSON.stringify({
                card: cardSubDist,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                submission_id: "sub-beta",
                run_id: "run-identical",
                at: 1797874500,
                body_sha: "sha-identical",
                problems: ["same failure text"],
              }),
            );
            yield* service.syncReviews;
            const subDistDispatches = dispatched.filter((c) => c.threadId === tSubDistinct);
            expect(subDistDispatches).toHaveLength(2);
            expect(subDistDispatches[0]!.commandId).not.toBe(subDistDispatches[1]!.commandId);
            expect(subDistDispatches[0]!.messageId).not.toBe(subDistDispatches[1]!.messageId);

            // #4b: Receipt with ONLY submission_id + native changes_requested with BOTH submission_id and run_id (>120s apart) -> pair & bounce ONCE
            const tSubPair = ThreadId.make("t-r4-sub-pair");
            registerThread(tSubPair);
            const cardSubPair = yield* seedAskCard(
              service,
              tSubPair,
              "msg-r4-sp",
              "fix pairing when receipt has submission_id only and native event has both submission_id and run_id",
            );
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSubPair}.json`),
              JSON.stringify({
                card: cardSubPair,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                submission_id: "sub-shared-42",
                at: 1797874600,
                body_sha: "sha-sp",
                problems: ["paired failure"],
              }),
            );
            yield* service.syncReviews;
            const dbSp = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSp
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797874850)",
              )
              .run(
                cardSubPair,
                JSON.stringify({
                  reason: "paired failure",
                  reviewer: "matt",
                  implementer: "t3",
                  submission_id: "sub-shared-42",
                  run_id: "run-extra-only-on-event",
                }),
              );
            dbSp.close();
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tSubPair)).toHaveLength(1);

            // #8: 5 failed review dispatches persist exhausted state BEFORE escalation; failed block CLI retries escalation ONLY (zero 6th dispatch)
            const tExhaust = ThreadId.make("t-r4-exhaust");
            registerThread(tExhaust);
            const cardExhaust = yield* seedAskCard(
              service,
              tExhaust,
              "msg-r4-ex",
              "fix bounded review dispatch retries when escalation block cli fails",
            );
            alwaysConfirmedRejectForPrefix.add(`hermes-kanban:review-fail:${cardExhaust}:`);
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardExhaust}.json`),
              JSON.stringify({
                card: cardExhaust,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797874900,
                body_sha: "sha-ex",
                problems: ["fails dispatch 5 times"],
              }),
            );
            setFakeHermesFailBlockEnv("1");
            for (let i = 0; i < 6; i += 1) {
              yield* service.syncReviews;
            }
            const exhaustAttemptsAfter6 = dispatchAttempts.filter((a) =>
              a.messageId.startsWith(`hermes-kanban:review-fail:${cardExhaust}:`),
            ).length;
            expect(exhaustAttemptsAfter6).toBe(5);
            // Repair block CLI: sweep 7 MUST escalate with ZERO additional dispatch attempts!
            setFakeHermesFailBlockEnv(undefined);
            yield* service.syncReviews;
            const exhaustAttemptsAfter7 = dispatchAttempts.filter((a) =>
              a.messageId.startsWith(`hermes-kanban:review-fail:${cardExhaust}:`),
            ).length;
            expect(exhaustAttemptsAfter7).toBe(5);
            const dbExCheck = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const exRow = dbExCheck
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(cardExhaust) as { status: string };
            dbExCheck.close();
            expect(exRow.status).toBe("blocked");

            // #8b: Ambiguous 5th review dispatch reconciled via projection before sweep 6 does NOT escalate or dispatch a 6th time
            const tAmbig5 = ThreadId.make("t-r4-ambig5");
            registerThread(tAmbig5);
            const cardAmbig5 = yield* seedAskCard(
              service,
              tAmbig5,
              "msg-r4-a5",
              "fix reconciling an ambiguous fifth review dispatch before retrying escalation",
            );
            const firstA5Before = dispatchAttempts.length;
            setFakeHermesFailBlockEnv("1");
            // Use native changes_requested event so the messageId is deterministic: hermes-kanban:review-fail:<card>:default:e-<id>
            const dbA5 = new NodeSqlite.DatabaseSync(env.dbPath);
            const a5Ev = dbA5
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797874955)",
              )
              .run(
                cardAmbig5,
                JSON.stringify({
                  reason: "ambiguous fifth attempt event",
                  reviewer: "matt",
                  implementer: "t3",
                }),
              );
            dbA5.close();
            const a5MsgId = `hermes-kanban:review-fail:${cardAmbig5}:default:e-${String(a5Ev.lastInsertRowid)}`;
            scriptedQueueByMessageId.set(a5MsgId, [
              "ambiguous_no_receipt",
              "ambiguous_no_receipt",
              "ambiguous_no_receipt",
              "ambiguous_no_receipt",
              "accept_receipt_and_ambiguous",
            ]);
            for (let i = 0; i < 5; i += 1) {
              yield* service.syncReviews;
            }
            expect(
              dispatchAttempts.slice(firstA5Before).filter((a) => a.messageId === a5MsgId),
            ).toHaveLength(5);
            // Now projection catches up with the accepted 5th message before sweep 6, and block CLI recovers:
            messagesByThread.get(tAmbig5)!.push({
              id: MessageId.make(a5MsgId),
              threadId: tAmbig5,
              role: "user",
              createdBy: "agent",
              text: "[Hermes Kanban review FAIL: reconciled]",
            } as unknown as OrchestrationV2ConversationMessage);
            setFakeHermesFailBlockEnv(undefined);
            yield* service.syncReviews;
            // Must reconcile as delivered (ZERO 6th dispatch, card stays ready — NOT blocked!)
            expect(
              dispatchAttempts.slice(firstA5Before).filter((a) => a.messageId === a5MsgId),
            ).toHaveLength(5);
            const dbA5Check = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            const a5Row = dbA5Check
              .prepare("SELECT status FROM tasks WHERE id = ?")
              .get(cardAmbig5) as { status: string };
            dbA5Check.close();
            expect(a5Row.status).toBe("ready");

            // #9a: Delayed older receipt from round 1 retires silently after round 2's native failure was already delivered
            const tSuper = ThreadId.make("t-r4-superseded");
            registerThread(tSuper);
            const cardSuper = yield* seedAskCard(
              service,
              tSuper,
              "msg-r4-sup",
              "fix retiring delayed older receipt after newer round native failure already delivered",
            );
            const dbSup = new NodeSqlite.DatabaseSync(env.dbPath);
            dbSup
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797875000)",
              )
              .run(cardSuper, JSON.stringify({ submitter: "t3", submission_id: "round-1" }));
            dbSup
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797875100)",
              )
              .run(cardSuper, JSON.stringify({ submitter: "t3", submission_id: "round-2" }));
            dbSup
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797875110)",
              )
              .run(
                cardSuper,
                JSON.stringify({
                  reason: "round 2 failure",
                  reviewer: "matt",
                  implementer: "t3",
                  submission_id: "round-2",
                }),
              );
            dbSup.close();
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tSuper)).toHaveLength(1);
            // Delayed round-1 receipt arrives on a later sweep -> MUST retire silently (still 1 dispatch!)
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardSuper}.json`),
              JSON.stringify({
                card: cardSuper,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                submission_id: "round-1",
                at: 1797875010,
                body_sha: "sha-sup-r1",
                problems: ["obsolete round 1 failure"],
              }),
            );
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tSuper)).toHaveLength(1);

            // #9b: Review failure whose originating T3 run was rolled_back retires as stale without bouncing
            const tRolled = ThreadId.make("t-r4-rolled-origin");
            registerThread(tRolled);
            const cardRolled = yield* seedAskCard(
              service,
              tRolled,
              "msg-r4-ro",
              "fix retiring review failure when originating T3 run was rolled back",
            );
            runsByThread.get(tRolled)!.push({
              id: RunId.make("run-r4-rolled"),
              threadId: tRolled,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r4-ro"),
              status: "rolled_back",
            } as unknown as OrchestrationV2Run);
            const dbRolled = new NodeSqlite.DatabaseSync(env.dbPath);
            dbRolled
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, 1797875200)",
              )
              .run(
                cardRolled,
                JSON.stringify({
                  submitter: "t3",
                  summary: "all 1 contract items verified in T3 run run-r4-rolled",
                }),
              );
            dbRolled.close();
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardRolled}.json`),
              JSON.stringify({
                card: cardRolled,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797875210,
                body_sha: "sha-rolled",
                problems: ["failure from rolled-back origin run"],
              }),
            );
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tRolled)).toHaveLength(0);

            // #10: Active run in `preparing` / `starting` / `waiting` blocks closeout, pending retry, AND review fail
            const tBusy = ThreadId.make("t-r4-busy-active");
            registerThread(tBusy);
            const cardBusy = yield* seedAskCard(
              service,
              tBusy,
              "msg-r4-busy",
              "fix busy checks to honor preparing, starting, and waiting active runs",
            );
            const busyPrepRun = {
              id: RunId.make("run-r4-prep"),
              threadId: tBusy,
              ordinal: 1,
              userMessageId: MessageId.make("msg-r4-busy"),
              status: "preparing",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tBusy)!.push(busyPrepRun);
            NodeFS.writeFileSync(
              NodePath.join(reviewsDir, `${cardBusy}.json`),
              JSON.stringify({
                card: cardBusy,
                board: "default",
                verdict: "fail",
                reviewer: "matt",
                owner: "t3",
                at: 1797875300,
                body_sha: "sha-busy",
                problems: ["must wait while preparing"],
              }),
            );
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tBusy)).toHaveLength(0);
            runsByThread.set(tBusy, [{ ...busyPrepRun, status: "waiting" } as OrchestrationV2Run]);
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tBusy)).toHaveLength(0);
            runsByThread.set(tBusy, [
              { ...busyPrepRun, status: "completed" } as OrchestrationV2Run,
            ]);
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tBusy)).toHaveLength(1);

            // #11: Unavailable named-board directory preserves pending closeout bounce and delivers once restored
            const tBoardUnavail = ThreadId.make("t-r4-board-unavail");
            registerThread(tBoardUnavail);
            const opsDir = NodePath.join(env.kanbanHome, "kanban", "boards", "ops");
            NodeFS.mkdirSync(opsDir, { recursive: true });
            const opsDbPath = NodePath.join(opsDir, "kanban.db");
            const opsDb = new NodeSqlite.DatabaseSync(opsDbPath);
            opsDb.exec(`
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
              CREATE TABLE task_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                created_at INTEGER NOT NULL
              );
            `);
            const opsQuote = "fix unavailable board storage dropping pending closeout bounce";
            const opsBody = renderAskCardBody(
              opsQuote,
              {
                threadId: tBoardUnavail,
                messageId: "msg-r4-ops",
                platform: "web",
                key: `ask:t3:${tBoardUnavail}`,
                tsMs: 1797875400000,
              },
              buildAskContract(opsQuote, "t_0f5ca001"),
            );
            opsDb
              .prepare(
                "INSERT INTO tasks (id, status, assignee, idempotency_key, workspace_path, branch_name, title, body, priority, created_at, started_at, completed_at) VALUES (?, 'ready', 't3', ?, NULL, NULL, ?, ?, 5, 1797875400, NULL, NULL)",
              )
              .run("t_0f5ca001", `ask:t3:${tBoardUnavail}`, `ask: ${opsQuote}`, opsBody);
            opsDb.close();

            const opsMsg = {
              id: MessageId.make("msg-r4-ops"),
              threadId: tBoardUnavail,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: opsQuote,
              attachments: [],
              streaming: false,
            } as unknown as OrchestrationV2ConversationMessage;
            messagesByThread.get(tBoardUnavail)!.push(opsMsg);
            const opsRun = {
              id: RunId.make("run-r4-ops"),
              threadId: tBoardUnavail,
              ordinal: 1,
              userMessageId: opsMsg.id,
              status: "completed",
            } as unknown as OrchestrationV2Run;
            runsByThread.get(tBoardUnavail)!.push(opsRun);
            itemsByThread.get(tBoardUnavail)!.push({
              id: TurnItemId.make("ti-r4-ops"),
              threadId: tBoardUnavail,
              runId: opsRun.id,
              nodeId: NodeId.make("n-r4-ops"),
              ordinal: 1,
              status: "completed",
              type: "file_change",
              files: [{ path: "src/ops.ts" }],
            } as unknown as OrchestrationV2TurnItem);
            const opsCloseoutMsgId = `hermes-kanban:closeout:${tBoardUnavail}:ops:t_0f5ca001`;
            scriptedQueueByMessageId.set(opsCloseoutMsgId, ["ambiguous_no_receipt"]);
            yield* service.handleEvent({
              type: "run.updated",
              threadId: tBoardUnavail,
              payload: opsRun,
            } as unknown as OrchestrationV2DomainEvent);
            expect(dispatched.filter((c) => c.threadId === tBoardUnavail)).toHaveLength(0);

            // Make `ops` board temporarily unavailable (replace directory with dangling symlink)
            const opsBackup = NodePath.join(env.root, "ops-backup");
            NodeFS.renameSync(opsDir, opsBackup);
            NodeFS.symlinkSync(NodePath.join(env.root, "missing-ops-mount"), opsDir);

            // Sweep while unavailable MUST preserve the pending bounce (neither deliver nor drop!)
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tBoardUnavail)).toHaveLength(0);

            // Restore `ops` board -> preserved pending bounce MUST now deliver!
            NodeFS.unlinkSync(opsDir);
            NodeFS.renameSync(opsBackup, opsDir);
            yield* service.syncReviews;
            expect(dispatched.filter((c) => c.threadId === tBoardUnavail)).toHaveLength(1);
            expect(dispatched.filter((c) => c.threadId === tBoardUnavail)[0]!.messageId).toBe(
              opsCloseoutMsgId,
            );
          }).pipe(Effect.provide(buildRuntimeLayer()));
        } finally {
          setFakeHermesFailBlockEnv(prevFailBlock);
          restoreBounceFlags();
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );
});
