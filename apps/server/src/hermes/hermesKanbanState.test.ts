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
  formatAskCardTitle,
  isHumanSurfaceUserMessage,
  kanbanIdempotencyKeyForThread,
  priorityForAsk,
  readAskReviewReceipt,
  readHermesKanbanCardById,
  readHermesKanbanCardsByPrefix,
  renderAskCardBody,
  sha256Hex,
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

describe("hermesKanbanState", () => {
  it("generates ask_core-compatible keys and recovers UUID threadIds unambiguously", () => {
    const uuid = "59232fc1-46e7-442e-ab4d-2a338212079a";
    const key1 = kanbanIdempotencyKeyForThread(uuid);
    const key2 = kanbanIdempotencyKeyForThread(uuid, "msg-abcdef1234567890");
    expect(key1).toBe(`ask:t3:${uuid}`);
    expect(key2).toBe(`ask:t3:${uuid}~msg-abcdef12`);
    // Matches kvnloo/home/plugins/ask-intake/ask_core.py INTAKE_KEY_RE
    const intakeKeyRe = /^ask:(?!t_[0-9a-f]{8}:)[^:\s]+:[^:\s]+$/;
    expect(intakeKeyRe.test(key1)).toBe(true);
    expect(intakeKeyRe.test(key2)).toBe(true);
    expect(threadIdFromAskKey(key1)).toBe(uuid);
    expect(threadIdFromAskKey(key2)).toBe(uuid);
  });

  it("extracts verbatim clauses and renders an ask-contract block with sha256 + default checks", () => {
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
  });

  it("classifies human asks, follow-ups, drops, questions, chats, and relays deterministically", () => {
    expect(classifyHumanMessage("fix the slow hermes call first").kind).toBe("ask");
    expect(classifyHumanMessage("can u have t3 hook into hermes kanban?").kind).toBe("ask");
    expect(classifyHumanMessage("ok").kind).toBe("chat");
    expect(classifyHumanMessage("/compact").kind).toBe("chat");
    expect(classifyHumanMessage("drop it").kind).toBe("drop");
    expect(classifyHumanMessage("what is the current status?").kind).toBe("question");
    expect(classifyHumanMessage("[Hermes Kanban review FAIL: t_12345678]").kind).toBe("relay");
    expect(classifyHumanMessage("[ASYNC DELEGATION BATCH COMPLETE]").kind).toBe("relay");
  });

  it("strictly gates human web/mobile messages away from server/agent/scheduled/delegated turns", () => {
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

  it("triggers shallow-exit only on unexecuted explicit change asks and respects negative controls", () => {
    // Positive: explicit change ask, 0 edits, 2 read commands
    const pos = detectShallowExit({
      userText: "fix the glass blur on mobile settings",
      assistantText: "I checked the file. Want me to go ahead and apply the patch?",
      turnItems: [makeCommandItem("git status"), makeCommandItem("grep -n blur apps/mobile")],
      hasPendingRuntimeRequest: false,
      hasQueuedRuns: false,
    });
    expect(pos.triggered).toBe(true);

    // Negative: edited a file -> never triggers
    const edited = detectShallowExit({
      userText: "fix the glass blur on mobile settings",
      assistantText: "Applied the fix and verified.",
      turnItems: [makeFileChangeItem("apps/mobile/Settings.tsx")],
      hasPendingRuntimeRequest: false,
      hasQueuedRuns: false,
    });
    expect(edited.triggered).toBe(false);

    // Negative: pure git push / merge command succeeded without file_change
    const pushed = detectShallowExit({
      userText: "push the branch and merge PR #232",
      assistantText: "Pushed and merged PR #232.",
      turnItems: [makeCommandItem("gh pr merge 232 --squash", { exitCode: 0 })],
      hasPendingRuntimeRequest: false,
      hasQueuedRuns: false,
    });
    expect(pushed.triggered).toBe(false);

    // Positive even with test command if assistant explicitly deflected to ask permission
    const deflected = detectShallowExit({
      userText: "implement the kanban bridge and run tests",
      assistantText: "Tests ran on baseline. Should I implement the changes now?",
      turnItems: [makeCommandItem("pnpm test", { exitCode: 0 })],
      hasPendingRuntimeRequest: false,
      hasQueuedRuns: false,
    });
    expect(deflected.triggered).toBe(true);

    // Negative: pure question -> never triggers
    const question = detectShallowExit({
      userText: "why is the test flaky?",
      assistantText: "Because of a race in the mock timer.",
      turnItems: [],
      hasPendingRuntimeRequest: false,
      hasQueuedRuns: false,
    });
    expect(question.triggered).toBe(false);

    // Negative: pending runtime request -> never triggers
    const pendingReq = detectShallowExit({
      userText: "fix the glass blur",
      assistantText: "Waiting for your approval.",
      turnItems: [],
      hasPendingRuntimeRequest: true,
      hasQueuedRuns: false,
    });
    expect(pendingReq.triggered).toBe(false);
  });

  it("reads Hermes Kanban sqlite rows and review receipts defensively", () => {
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
          created_at INTEGER,
          started_at INTEGER,
          completed_at INTEGER
        );
      `);
      db.prepare(
        "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        "t_aa11bb22",
        "ready",
        "t3",
        "ask:t3:59232fc1-46e7-442e-ab4d-2a338212079a",
        "/Volumes/Ephemeral/wt/test",
        "feat/test",
        "ask: hook t3 into kanban",
        100,
        null,
        null,
      );
      db.close();

      const byId = readHermesKanbanCardById(root, "t_aa11bb22");
      expect(byId?.id).toBe("t_aa11bb22");
      expect(byId?.assignee).toBe("t3");
      expect(byId?.workspacePath).toBe("/Volumes/Ephemeral/wt/test");

      const byPrefix = readHermesKanbanCardsByPrefix(root, "ask:t3:");
      expect(byPrefix.length).toBe(1);
      expect(byPrefix[0]?.id).toBe("t_aa11bb22");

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
          at: 1797868123,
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
