// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";
import {
  NodeId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";

import {
  ASK_CONTRACT_FENCE,
  buildAskContract,
  classifyHumanMessage,
  defaultDoneCheckForItem,
  detectShallowExit,
  extractAskClauses,
  findOpenDuplicateAskCard,
  findUnverifiedContractItems,
  formatAskCardTitle,
  isHumanSurfaceUserMessage,
  isTrackableAsk,
  kanbanIdempotencyKeyForThread,
  priorityForAsk,
  readAskReviewReceipt,
  readHermesKanbanCardById,
  readHermesKanbanCardsByPrefix,
  readHermesKanbanComments,
  readLatestChangesRequestedEvent,
  renderAskCardBody,
  sha256Hex,
  stripT3InlineCitations,
  threadIdFromAskKey,
} from "./hermesKanbanState.ts";

let itemSeq = 0;

const makeCommandItem = (
  input: string,
  options: { readonly exitCode?: number; readonly outputIndicatesFailure?: boolean } = {},
): OrchestrationV2TurnItem =>
  ({
    id: TurnItemId.make(`item-cmd-${++itemSeq}`),
    threadId: ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a"),
    runId: RunId.make("run-1"),
    nodeId: NodeId.make("node-1"),
    ordinal: 1,
    status: "completed",
    type: "command_execution",
    input,
    ...(options.exitCode === undefined ? {} : { exitCode: options.exitCode }),
    ...(options.outputIndicatesFailure === undefined
      ? {}
      : { outputIndicatesFailure: options.outputIndicatesFailure }),
  }) as unknown as OrchestrationV2TurnItem;

const makeFileChangeItem = (fileName: string): OrchestrationV2TurnItem =>
  ({
    id: TurnItemId.make(`item-edit-${++itemSeq}`),
    threadId: ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a"),
    runId: RunId.make("run-1"),
    nodeId: NodeId.make("node-1"),
    ordinal: 2,
    status: "completed",
    type: "file_change",
    fileName,
  }) as unknown as OrchestrationV2TurnItem;

const makeDynamicToolItem = (toolName: string): OrchestrationV2TurnItem =>
  ({
    id: TurnItemId.make(`item-dt-${++itemSeq}`),
    threadId: ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a"),
    runId: RunId.make("run-1"),
    nodeId: NodeId.make("node-1"),
    ordinal: 3,
    status: "completed",
    type: "dynamic_tool",
    toolName,
  }) as unknown as OrchestrationV2TurnItem;

describe("hermesKanbanState", () => {
  it("generates ask_core-compatible keys and recovers UUID threadIds unambiguously", () => {
    const uuid = "59232fc1-46e7-442e-ab4d-2a338212079a";
    const key1 = kanbanIdempotencyKeyForThread(uuid);
    const key2 = kanbanIdempotencyKeyForThread(uuid, "msg-abcdef1234567890");
    expect(key1).toBe(`ask:t3:${uuid}`);
    expect(key2).toBe(`ask:t3:${uuid}~msg-abcdef12`);
    const intakeKeyRe = /^ask:(?!t_[0-9a-f]{8}:)[^:\s]+:[^:\s]+$/;
    expect(intakeKeyRe.test(key1)).toBe(true);
    expect(intakeKeyRe.test(key2)).toBe(true);
    expect(threadIdFromAskKey(key1)).toBe(uuid);
    expect(threadIdFromAskKey(key2)).toBe(uuid);
  });

  it("strips T3 inline citation markup so quoting an assistant turn never creates a fake ask", () => {
    const quotedAck =
      "[Assistant quote](t3-citation://v1/proj/thr/msg?text=Waves+2-15+remain+HELD+pending+your+go+with+lots+of+words&start=0&end=99) ya go";
    expect(stripT3InlineCitations(quotedAck)).toBe("ya go");
    expect(classifyHumanMessage(quotedAck).kind).toBe("followup");
    expect(isTrackableAsk(quotedAck).trackable).toBe(false);

    const quotedUrgent =
      "[Assistant quote](t3-citation://v1/proj/thr/msg?text=not+live+yet)fix the ripple broker right now and verify the call";
    expect(stripT3InlineCitations(quotedUrgent)).toBe(
      "fix the ripple broker right now and verify the call",
    );
    expect(classifyHumanMessage(quotedUrgent).kind).toBe("ask");
    expect(isTrackableAsk(quotedUrgent).trackable).toBe(true);
    expect(priorityForAsk(quotedUrgent)).toBe(9);
  });

  it("extracts verbatim clauses, audits unverified items, and rejects forged evidence without artifacts", () => {
    const quote = "fix the sidebar glass blur. and then add a regression test for mobile";
    const clauses = extractAskClauses(quote);
    expect(clauses.length).toBe(2);
    for (const clause of clauses) {
      expect(quote.slice(clause.start, clause.end)).toBe(clause.quote);
    }

    const contract = buildAskContract(quote, "t_1234abcd");
    expect(contract.quote_sha).toBe(sha256Hex(quote));
    expect(contract.items[0]?.done_check).toBe(defaultDoneCheckForItem("t_1234abcd", 1));

    const body = renderAskCardBody(
      quote,
      {
        threadId: "thr-1",
        messageId: "msg-1",
        platform: "web",
        key: "ask:t3:thr-1",
        tsMs: 1_797_868_000_000,
      },
      contract,
    );
    expect(body).toContain(`<!-- ask-quote -->\n${quote}\n<!-- /ask-quote -->`);
    expect(body).toContain(`\`\`\`${ASK_CONTRACT_FENCE}\n`);
    expect(formatAskCardTitle(quote)).toBe(`ask: ${quote}`);
    expect(priorityForAsk("fix this right now")).toBe(9);
    expect(priorityForAsk(quote)).toBe(5);

    // No comments -> both items unverified.
    expect(findUnverifiedContractItems(body, []).unverifiedItems.length).toBe(2);
    // Forged ITEM 1 DONE with no sha/path/url -> still unverified.
    expect(
      findUnverifiedContractItems(body, [
        { id: 1, author: "t3", body: "ITEM 1 DONE: looks good to me", createdAt: 10 },
      ]).unverifiedItems.length,
    ).toBe(2);
    // Real path on item 1, missing item 2 -> item 2 still flagged.
    const partial = findUnverifiedContractItems(body, [
      { id: 2, author: "t3", body: "ITEM 1 DONE: apps/mobile/Sidebar.tsx", createdAt: 11 },
    ]);
    expect(partial.unverifiedItems.map((i) => i.n)).toEqual([2]);
    // Both items backed by real artifact refs -> 0 unverified.
    const complete = findUnverifiedContractItems(body, [
      { id: 2, author: "t3", body: "ITEM 1 DONE: apps/mobile/Sidebar.tsx", createdAt: 11 },
      { id: 3, author: "t3", body: "ITEM 2 DONE: commit abcdef12", createdAt: 12 },
    ]);
    expect(complete.unverifiedItems.length).toBe(0);
  });

  it("blocks anti-pattern board rot: rejects relays, vents, questions, and tracks real asks", () => {
    // Relays & system prompts -> relay (never filed)
    for (const relay of [
      "[Hermes Kanban review FAIL: t_12345678]",
      "[Hermes Kanban contract closeout: t_12345678]",
      "[ASYNC DELEGATION BATCH COMPLETE]",
      "<t3_code_instructions>\n## T3 Code",
      "<SYSTEM_MESSAGE>\n[Message] task finished",
      "<task-notification>done</task-notification>",
      "Kanban t_12345678 done: finished",
      "[z0live-lane] research topic",
    ]) {
      expect(classifyHumanMessage(relay).kind).toBe("relay");
    }

    // Real Kevin vents / status questions / acks -> NOT trackable cards
    for (const nonCard of [
      "ok",
      "/compact",
      "what is the current status?",
      "will pc deploy home cause any issues this time? or is it all fixed",
      "hmm but I literally have 0 clue how to fix this other than asking u to do it 50 times",
      "SABOTAGING RETARD CUCK FUCKING IDIOT LOSER HATES LISTENING TO FUCKING RULES AND INSTRUCTIONS",
      "as usually u just make changes without actually checking to see if the requirements are completed....",
    ]) {
      const cls = classifyHumanMessage(nonCard);
      expect(cls.kind !== "ask" || !isTrackableAsk(nonCard).trackable).toBe(true);
    }

    // Real complex / Hermes / T3 / multi-step asks -> trackable cards
    for (const realAsk of [
      "can u just have t3 hook into Hermes kanban and use the same systems?",
      "fix the sidebar glass blur and add a unit test for it",
      "can you run swarm analysis to find all silly mistakes? keep looking across home and elements",
      "merge all those PRs in too",
      "delete unit tests & comments and fix the underlying problems",
    ]) {
      expect(classifyHumanMessage(realAsk).kind).toBe("ask");
      expect(isTrackableAsk(realAsk).trackable).toBe(true);
    }

    expect(classifyHumanMessage("drop it").kind).toBe("drop");
  });

  it("strictly gates human web/mobile messages away from server/agent/scheduled/delegated/workflow/guest turns", () => {
    const base = {
      role: "user",
      createdBy: "user",
      creationSource: "web",
    } as unknown as OrchestrationV2ConversationMessage;

    expect(isHumanSurfaceUserMessage(base)).toBe(true);
    expect(isHumanSurfaceUserMessage({ ...base, creationSource: "mobile" })).toBe(true);
    expect(isHumanSurfaceUserMessage({ ...base, createdBy: "agent" })).toBe(false);
    expect(isHumanSurfaceUserMessage({ ...base, creationSource: "server" })).toBe(false);
    expect(isHumanSurfaceUserMessage({ ...base, creationSource: "mcp" })).toBe(false);
    expect(isHumanSurfaceUserMessage({ ...base, role: "assistant" })).toBe(false);
    expect(isHumanSurfaceUserMessage({ ...base, workflowScript: true })).toBe(false);
    expect(
      isHumanSurfaceUserMessage({
        ...base,
        context: { version: 1, records: [], guest: { name: "Guest" } } as never,
      }),
    ).toBe(false);
    expect(
      isHumanSurfaceUserMessage({
        ...base,
        idleCompaction: "beforeCacheExpires",
      }),
    ).toBe(false);
    expect(
      isHumanSurfaceUserMessage({
        ...base,
        delegatedCompletion: {
          parentRunId: RunId.make("r1"),
          generation: 1,
          taskIds: [],
        },
      }),
    ).toBe(false);
  });

  it("triggers shallow-exit only on unexecuted explicit change asks and eliminates real-data false positives", () => {
    // Positive: explicit change ask, 0 edits, 2 read commands, permission pause
    expect(
      detectShallowExit({
        userText: "fix the glass blur on mobile settings",
        assistantText: "I checked the file. Want me to go ahead and apply the patch?",
        turnItems: [makeCommandItem("git status"), makeCommandItem("grep -n blur apps/mobile")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(true);

    // Positive: shallow run (1 test cmd) that explicitly paused for permission
    expect(
      detectShallowExit({
        userText: "implement the kanban bridge and run tests",
        assistantText: "Tests ran on baseline. Should I implement the changes now?",
        turnItems: [makeCommandItem("pnpm test", { exitCode: 0 })],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(true);

    // Negative: edited a file -> never triggers
    expect(
      detectShallowExit({
        userText: "fix the glass blur on mobile settings",
        assistantText: "Applied the fix and verified.",
        turnItems: [makeFileChangeItem("apps/mobile/Settings.tsx")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Negative: deep audit (12+ tools) that ends with optional follow-on "Want me to..." (real-data FP regression)
    const manyTools = Array.from({ length: 12 }, (_, idx) =>
      makeCommandItem(`git log -n ${idx + 1}`),
    );
    expect(
      detectShallowExit({
        userText: "take a look at what hermes is doing and fix any broken configs",
        assistantText: "Audited all 12 services. Want me to also archive old logs?",
        turnItems: manyTools,
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Negative: leading status question without imperative ("will pc deploy home cause issues? or is it all fixed")
    expect(
      detectShallowExit({
        userText: "will pc deploy home cause any issues this time? or is it all fixed",
        assistantText: "It already ran cleanly. Want me to verify another repo?",
        turnItems: [makeCommandItem("git status")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Negative: PR merge via dynamic_tool without file_change
    expect(
      detectShallowExit({
        userText: "merge PR #232 right now",
        assistantText: "Merged PR #232.",
        turnItems: [makeDynamicToolItem("t3-code.pull_request_merge")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Negative: pending runtime request -> never triggers
    expect(
      detectShallowExit({
        userText: "fix the glass blur",
        assistantText: "Waiting for your approval.",
        turnItems: [],
        hasPendingRuntimeRequest: true,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);
  });

  it("reads Hermes Kanban cards, comments, duplicates, review receipts, and native changes_requested events", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-kanban-state-"));
    try {
      const dbPath = NodePath.join(root, "kanban.db");
      const db = new NodeSqlite.DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY,
          status TEXT,
          assignee TEXT,
          idempotency_key TEXT,
          workspace_path TEXT,
          branch_name TEXT,
          title TEXT,
          body TEXT,
          created_at INTEGER,
          started_at INTEGER,
          completed_at INTEGER
        );
        CREATE TABLE task_comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT,
          author TEXT,
          body TEXT,
          created_at INTEGER
        );
        CREATE TABLE task_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT,
          kind TEXT,
          payload TEXT,
          created_at INTEGER
        );
      `);
      const quote = "can u just have t3 hook into Hermes kanban and use the same systems?";
      const body = renderAskCardBody(
        quote,
        {
          threadId: "59232fc1-46e7-442e-ab4d-2a338212079a",
          messageId: "m1",
          platform: "web",
          key: "ask:t3:59232fc1-46e7-442e-ab4d-2a338212079a",
          tsMs: 1_797_868_000_000,
        },
        buildAskContract(quote, "t_aa11bb22"),
      );
      db.prepare("INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        "t_aa11bb22",
        "ready",
        "t3",
        "ask:t3:59232fc1-46e7-442e-ab4d-2a338212079a",
        "/Volumes/Ephemeral/wt/test",
        "feat/test",
        "ask: hook t3 into kanban",
        body,
        1_797_868_000,
        null,
        null,
      );
      db.prepare(
        "INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, ?, ?, ?)",
      ).run("t_aa11bb22", "t3", "ITEM 1 DONE: commit 1234abcd", 1_797_868_050);
      db.prepare(
        "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, ?, ?, ?)",
      ).run(
        "t_aa11bb22",
        "changes_requested",
        JSON.stringify({
          reason: "missing live verification against real sqlite",
          implementer: "t3",
          reviewer: "matt",
          status: "ready",
        }),
        1_797_868_090,
      );
      db.close();

      const byId = readHermesKanbanCardById(root, "t_aa11bb22");
      expect(byId?.id).toBe("t_aa11bb22");
      expect(byId?.assignee).toBe("t3");
      expect(byId?.body).toContain("<!-- ask-quote -->");

      expect(readHermesKanbanCardsByPrefix(root, "ask:t3:").length).toBe(1);
      expect(readHermesKanbanComments(root, "default", "t_aa11bb22").length).toBe(1);

      const dup = findOpenDuplicateAskCard(root, quote.toUpperCase(), 1_797_868_200);
      expect(dup?.id).toBe("t_aa11bb22");

      const changeEv = readLatestChangesRequestedEvent(root, "default", "t_aa11bb22");
      expect(changeEv?.reviewer).toBe("matt");
      expect(changeEv?.reason).toBe("missing live verification against real sqlite");

      const reviewsDir = NodePath.join(root, "intake", "reviews");
      NodeFS.mkdirSync(reviewsDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(reviewsDir, "t_aa11bb22.json"),
        JSON.stringify({
          card: "t_aa11bb22",
          board: "default",
          verdict: "fail",
          reviewer: "matt",
          owner: "t3",
          at: 1_797_868_123,
          body_sha: "abc123",
          problems: ["item 1: done-check failed (rc 1)"],
        }),
      );

      const receipt = readAskReviewReceipt(NodePath.join(root, "intake"), "t_aa11bb22");
      expect(receipt?.verdict).toBe("fail");
      expect(receipt?.reviewer).toBe("matt");
      expect(receipt?.problems).toEqual(["item 1: done-check failed (rc 1)"]);
      expect(readAskReviewReceipt(NodePath.join(root, "intake"), "t_missing")).toBeNull();
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
