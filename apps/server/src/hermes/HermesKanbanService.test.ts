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
    T3_ASK_REVIEW_SCRIPT: process.env["T3_ASK_REVIEW_SCRIPT"],
  };
  process.env["HERMES_KANBAN_HOME"] = env.kanbanHome;
  process.env["ASK_INTAKE_STATE"] = env.intakeState;
  process.env["HERMES_BIN"] = env.stubPath;
  // Point away from any host ask_review.py so the unit test exercises the fake CLI cleanly.
  process.env["T3_ASK_REVIEW_SCRIPT"] = NodePath.join(env.kanbanHome, "nonexistent_ask_review.py");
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
            expect(rows1[0]!["workspace_path"]).toBe("/Volumes/Ephemeral/wt/t3-test-wt");
            expect(rows1[0]!["branch_name"]).toBe("feat/t3-test");
            expect(rows1[0]!["body"]).toContain(`kanban-ro ${cardId} --comments`);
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

            // Once matt reopens card back to ready/t3 -> syncReviews dispatches exact failed items ONCE
            const dbReopen = new NodeSqlite.DatabaseSync(env.dbPath);
            dbReopen
              .prepare("UPDATE tasks SET status = 'ready', assignee = 't3' WHERE id = ?")
              .run(cardId);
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

            // 7b. Native Hermes `kanban_request_changes` (`changes_requested` task_event) also bounces (2nd bounce)
            const dbNativeChanges = new NodeSqlite.DatabaseSync(env.dbPath);
            dbNativeChanges
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797868600)",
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

            // Bounce cap (MAX_REVIEW_BOUNCES_PER_CARD = 2): a 3rd FAIL event never loops
            const dbThirdFail = new NodeSqlite.DatabaseSync(env.dbPath);
            dbThirdFail
              .prepare(
                "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, 1797868700)",
              )
              .run(
                cardId,
                JSON.stringify({
                  reason: "third bounce must be capped",
                  implementer: "t3",
                  reviewer: "matt",
                  status: "ready",
                }),
              );
            dbThirdFail.close();
            yield* service.syncReviews;
            expect(dispatched.length).toBe(4);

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
    "preserves original quote across restart, dedupes cross-thread repeats, and archives card cleanly on 'drop it'",
    () =>
      Effect.gen(function* () {
        const env = makeFakeHermesEnv();
        const restoreEnv = overrideKanbanEnv(env);

        const threadA = ThreadId.make("aaaaaaaa-1111-2222-3333-444444444444");
        const threadB = ThreadId.make("bbbbbbbb-1111-2222-3333-444444444444");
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

        // Pre-seed an open ask card BEFORE the service boots (simulating a T3 server restart).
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
        dbSeed.close();

        const threads = new Map<ThreadId, OrchestrationV2AppThread>([
          [threadA, makeThread(threadA, { worktreePath: null, branch: null })],
          [threadB, makeThread(threadB, { worktreePath: null, branch: null })],
        ]);
        const messagesByThread = new Map<ThreadId, OrchestrationV2ConversationMessage[]>([
          [threadA, []],
          [threadB, []],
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
                        turnItems: [],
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

            // 1. After restart (empty stateRef), follow-up on threadA recovers preCardId and NEVER overwrites its quote
            const followMsg = {
              id: MessageId.make("post-restart-1"),
              threadId: threadA,
              role: "user",
              createdBy: "user",
              creationSource: "web",
              text: "make sure cos_loop skips external harness cards too",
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
            const totalAfterRestart = (
              dbAfterRestart.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }
            ).c;
            dbAfterRestart.close();
            expect(totalAfterRestart).toBe(1);
            expect(taskAfterRestart.body).toContain(originalQuote);

            // 2. Pasting the exact same ask in threadB dedupes against preCardId instead of creating a duplicate
            const dupMsg = {
              id: MessageId.make("dup-thread-b"),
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
              payload: dupMsg,
            } as unknown as OrchestrationV2DomainEvent);

            const dbAfterDup = new NodeSqlite.DatabaseSync(env.dbPath, { readOnly: true });
            expect(
              (dbAfterDup.prepare("SELECT COUNT(*) as c FROM tasks").get() as { c: number }).c,
            ).toBe(1);
            dbAfterDup.close();

            // 3. Kevin says "drop it" on threadA -> archives preCardId + writes outcome="drop" with text_sha
            const dropMsg = {
              id: MessageId.make("drop-1"),
              threadId: threadA,
              role: "user",
              createdBy: "user",
              creationSource: "mobile",
              text: "drop it",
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
            const dropRow = journalRows.find((r) => r["outcome"] === "drop");
            expect(dropRow?.["card"]).toBe(preCardId);
            expect(dropRow?.["text_sha"]).toBe(sha256Hex("drop it"));

            // Completing the drop run never dispatches a closeout or shallow bounce
            yield* service.handleEvent({
              type: "run.updated",
              threadId: threadA,
              payload: {
                id: RunId.make("run-drop"),
                threadId: threadA,
                ordinal: 1,
                userMessageId: dropMsg.id,
                status: "completed",
              },
            } as unknown as OrchestrationV2DomainEvent);
            expect(dispatched.length).toBe(0);
          }).pipe(Effect.provide(testLayer));
        } finally {
          restoreEnv();
          NodeFS.rmSync(env.root, { recursive: true, force: true });
        }
      }),
  );
});
