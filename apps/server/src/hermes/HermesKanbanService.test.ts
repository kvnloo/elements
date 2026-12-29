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
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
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
});
