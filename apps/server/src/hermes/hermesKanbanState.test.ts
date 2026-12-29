// oxlint-disable effecttsgo/node-builtin-import -- builds real Hermes Kanban SQLite fixtures synchronously.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";
import { NodeId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";

import {
  ASK_CONTRACT_FENCE,
  buildAskContract,
  classifyHumanMessage,
  defaultDoneCheckForItem,
  detectShallowExit,
  extractAskClauses,
  extractDropTargetCardId,
  findOpenDuplicateAskCard,
  findUnverifiedContractItems,
  formatAskCardTitle,
  hasLocalHermesKanbanStore,
  isHumanSurfaceUserMessage,
  isTrackableAsk,
  kanbanIdempotencyKeyForThread,
  priorityForAsk,
  readAskReviewReceipt,
  readAskReviewReceiptResult,
  readHermesKanbanCardById,
  readHermesKanbanCardByIdResult,
  readHermesKanbanCardsByPrefix,
  readHermesKanbanCardsByPrefixResult,
  readHermesKanbanComments,
  readHermesKanbanCommentsResult,
  readLatestChangesRequestedEvent,
  readLatestChangesRequestedEventResult,
  readReviewRequestedEventsResult,
  renderAskCardBody,
  sha256Hex,
  stripT3InlineCitations,
  threadIdFromAskKey,
  validateAskReviewScript,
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

const makeFileChangeItem = (
  fileName: string,
  status: "completed" | "failed" = "completed",
): OrchestrationV2TurnItem =>
  ({
    id: TurnItemId.make(`item-edit-${++itemSeq}`),
    threadId: ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a"),
    runId: RunId.make("run-1"),
    nodeId: NodeId.make("node-1"),
    ordinal: 2,
    status,
    type: "file_change",
    fileName,
  }) as unknown as OrchestrationV2TurnItem;

const makeSubagentItem = (): OrchestrationV2TurnItem =>
  ({
    id: TurnItemId.make(`item-sub-${++itemSeq}`),
    threadId: ThreadId.make("59232fc1-46e7-442e-ab4d-2a338212079a"),
    runId: RunId.make("run-1"),
    nodeId: NodeId.make("node-1"),
    ordinal: 4,
    status: "completed",
    type: "subagent",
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
    const keyShort = kanbanIdempotencyKeyForThread(uuid, "msg-human-3");
    const keyLongA = kanbanIdempotencyKeyForThread(uuid, "message-shared-prefix-0001");
    const keyLongB = kanbanIdempotencyKeyForThread(uuid, "message-shared-prefix-0002");
    expect(key1).toBe(`ask:t3:${uuid}`);
    expect(keyShort).toBe(`ask:t3:${uuid}~msg-human-3`);
    expect(keyLongA).not.toBe(keyLongB);
    const intakeKeyRe = /^ask:(?!t_[0-9a-f]{8}:)[^:\s]+:[^:\s]+$/;
    expect(intakeKeyRe.test(key1)).toBe(true);
    expect(intakeKeyRe.test(keyShort)).toBe(true);
    expect(intakeKeyRe.test(keyLongA)).toBe(true);
    expect(threadIdFromAskKey(key1)).toBe(uuid);
    expect(threadIdFromAskKey(keyShort)).toBe(uuid);
    expect(threadIdFromAskKey(keyLongA)).toBe(uuid);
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
    // Forged outsider and non-artifact/ambient comments -> still unverified.
    expect(
      findUnverifiedContractItems(body, [
        { id: 1, author: "t3", body: "ITEM 1 DONE: looks good to me", createdAt: 10 },
        {
          id: 2,
          author: "outsider",
          body: "Do not accept ITEM 1 DONE: / or ITEM 2 DONE: deadbee",
          createdAt: 11,
        },
        { id: 3, author: "t3", body: "ITEM 1 DONE: /", createdAt: 12 },
        { id: 4, author: "t3", body: "ITEM 1 DONE: /dev/null", createdAt: 13 },
        { id: 5, author: "t3", body: "ITEM 2 DONE: deadbee", createdAt: 14 },
        { id: 6, author: "outsider", body: "ITEM 1 DONE: apps/mobile/Sidebar.tsx", createdAt: 15 },
      ]).unverifiedItems.length,
    ).toBe(2);
    // Real path on item 1 from trusted author, missing item 2 -> item 2 still flagged.
    const partial = findUnverifiedContractItems(body, [
      { id: 7, author: "t3", body: "ITEM 1 DONE: apps/mobile/Sidebar.tsx", createdAt: 16 },
    ]);
    expect(partial.unverifiedItems.map((i) => i.n)).toEqual([2]);
    // Both items backed by real artifact refs -> 0 unverified.
    const complete = findUnverifiedContractItems(body, [
      { id: 7, author: "t3", body: "ITEM 1 DONE: apps/mobile/Sidebar.tsx", createdAt: 16 },
      { id: 8, author: "t3", body: "ITEM 2 DONE: commit abcdef12", createdAt: 17 },
    ]);
    expect(complete.unverifiedItems.length).toBe(0);

    // Non-BMP emoji + accented Unicode spans use Python code-point indices and preserve leading 1-word imperatives.
    const emojiQuote = "ship it 🚀 now. then fix the café build";
    const emojiClauses = extractAskClauses(emojiQuote);
    expect(emojiClauses.map((c) => c.quote)).toEqual([
      "ship it 🚀 now.",
      "then fix the café build",
    ]);
    const codePoints = [...emojiQuote];
    for (const clause of emojiClauses) {
      expect(codePoints.slice(clause.start, clause.end).join("")).toBe(clause.quote);
    }
    expect(emojiClauses[0]?.start).toBe(0);
    expect(emojiClauses[0]?.end).toBe(14);
    expect(emojiClauses[1]?.start).toBe(15);

    const shortLead = extractAskClauses("Deploy. Verify the server.");
    expect(shortLead.map((c) => c.quote)).toEqual(["Deploy.", "Verify the server."]);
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
      '[T3 Code: the agent in T3 thread "demo" sent this message, not the user.]',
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
      "oh so as usual, we plan the work, u tell me ur working on it, gaslighting me into believing it's done & no matter what I do, you won't tell me it's not done until several days later when it's now powerful enough for u to say \"ah yes\" then u never actually do x bc u just lie",
      "Research engine (ABAB): built and merged, not live yet. It's meant to refuse repeats of failed experiments; I'll test that once it's live.\n?? wait wtf we already had one??? it's the abab meta skill in my kvnloo repo?",
      "Can you explain how Hermes Kanban works?",
      "I never asked you to touch that file",
    ]) {
      const cls = classifyHumanMessage(nonCard);
      expect(cls.kind !== "ask" || !isTrackableAsk(nonCard).trackable).toBe(true);
    }

    // Real complex / Hermes / T3 / multi-step asks -> trackable cards
    const longBuildPlan =
      "New operating model. Goal: stop system rot. Build in this order, prove each step before the next.\n\n" +
      Array.from(
        { length: 18 },
        (_, i) =>
          `${i + 1}. Step ${i + 1}: build and verify module ${i + 1} cleanly across the stack.`,
      ).join("\n");
    for (const realAsk of [
      "can u just have t3 hook into Hermes kanban and use the same systems?",
      "fix the sidebar glass blur and add a unit test for it",
      "can you run swarm analysis to find all silly mistakes? keep looking across home and elements",
      "merge all those PRs in too",
      "delete unit tests & comments and fix the underlying problems",
      "ya pls fix it and stop the gcp tests and update it to use v7 instead",
      "Please do not drop it. Fix T3 instead.",
      longBuildPlan,
    ]) {
      expect(classifyHumanMessage(realAsk).kind).toBe("ask");
      expect(isTrackableAsk(realAsk).trackable).toBe(true);
    }

    expect(classifyHumanMessage("drop it").kind).toBe("drop");
    expect(classifyHumanMessage("kill it and restart the gateway").kind).not.toBe("drop");
    expect(extractDropTargetCardId("drop t_12345678")).toBe("t_12345678");
    expect(extractDropTargetCardId("Please do not drop t_12345678")).toBeNull();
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

    // Negative (Opus P1.5): read-only audit with "do NOT edit, don't deploy" -> NEVER bounces
    expect(
      detectShallowExit({
        userText:
          "Audit kvnloo/home#1112 and kvnloo/elements#241. Do NOT edit files, don't deploy, read-only.",
        assistantText: "Audit complete with 5 P1 findings.",
        turnItems: [makeSubagentItem(), makeCommandItem("git diff")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Negative (Codex RUN 12241): troubleshooting question "how can we fix it?" -> NEVER bounces
    expect(
      detectShallowExit({
        userText: "how can we fix it im so annoyed?\nhow can we test and enforce this?",
        assistantText: "Here are the three options.",
        turnItems: [makeCommandItem("git status")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(false);

    // Positive (Codex): failed file_change does NOT count as a completed edit
    expect(
      detectShallowExit({
        userText: "fix the glass blur on mobile settings",
        assistantText: "Hit a conflict trying to edit.",
        turnItems: [makeFileChangeItem("apps/mobile/Settings.tsx", "failed")],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(true);

    // Positive (Codex): `npm --version` does NOT count as a mutation/verification command
    expect(
      detectShallowExit({
        userText: "fix the glass blur on mobile settings",
        assistantText: "Checked node environment.",
        turnItems: [makeCommandItem("npm --version", { exitCode: 0 })],
        hasPendingRuntimeRequest: false,
        hasQueuedRuns: false,
      }).triggered,
    ).toBe(true);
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

      const dup = findOpenDuplicateAskCard(
        root,
        "59232fc1-46e7-442e-ab4d-2a338212079a",
        quote.toUpperCase(),
        1_797_868_200,
      );
      expect(dup?.id).toBe("t_aa11bb22");

      // Scoped strictly to same thread + assignee=t3: another thread never hijacks this card.
      expect(
        findOpenDuplicateAskCard(root, "other-thread-id", quote.toUpperCase(), 1_797_868_200),
      ).toBeNull();

      // Deploy-order compatibility check on ask_review.py
      const oldScript = NodePath.join(root, "old_ask_review.py");
      const newScript = NodePath.join(root, "new_ask_review.py");
      NodeFS.writeFileSync(oldScript, "def cmd_submit(a): pass\n");
      NodeFS.writeFileSync(
        newScript,
        "EXTERNAL_HARNESS_OWNERS = {'t3'}\ndef _submit_actor(row): return 't3'\n",
      );
      expect(validateAskReviewScript(oldScript).ok).toBe(false);
      expect(validateAskReviewScript(newScript).ok).toBe(true);
      expect(validateAskReviewScript(null).ok).toBe(false);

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

  it("preserves separate review identity fields, extracts originRunId, and reports unavailable Kanban storage", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-kanban-state-r4-"));
    const chmodTargets: string[] = [];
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
      db.prepare(
        "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, ?)",
      ).run(
        "t_r4card01",
        JSON.stringify({
          submission_id: "sub-1",
          run_id: "run-shared",
          summary: "all 1 contract items verified in T3 run run-origin-summary",
        }),
        1_797_870_000,
      );
      db.prepare(
        "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'review_requested', ?, ?)",
      ).run(
        "t_r4card01",
        JSON.stringify({
          submission_id: "sub-2",
          t3_run_id: "run-origin-explicit",
        }),
        1_797_870_050,
      );
      db.prepare(
        "INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?, 'changes_requested', ?, ?)",
      ).run(
        "t_r4card01",
        JSON.stringify({
          reason: "verify separate identifiers",
          reviewer: "matt",
          implementer: "t3",
          submission_id: "sub-2",
          run_id: "run-shared",
          review_run_id: "rev-run-99",
        }),
        1_797_870_060,
      );
      db.close();

      const reqEvents = readReviewRequestedEventsResult(root, "default", "t_r4card01");
      expect(reqEvents.ok).toBe(true);
      if (reqEvents.ok) {
        expect(reqEvents.events).toHaveLength(2);
        expect(reqEvents.events[0]?.submissionId).toBe("sub-1");
        expect(reqEvents.events[0]?.runId).toBe("run-shared");
        expect(reqEvents.events[0]?.originRunId).toBe("run-origin-summary");
        expect(reqEvents.events[1]?.submissionId).toBe("sub-2");
        expect(reqEvents.events[1]?.originRunId).toBe("run-origin-explicit");
      }

      const evRes = readLatestChangesRequestedEventResult(root, "default", "t_r4card01");
      expect(evRes.ok).toBe(true);
      if (evRes.ok) {
        expect(evRes.event?.submissionId).toBe("sub-2");
        expect(evRes.event?.runId).toBe("run-shared");
        expect(evRes.event?.reviewRunId).toBe("rev-run-99");
      }

      const intakeDir = NodePath.join(root, "intake");
      const reviewsDir = NodePath.join(intakeDir, "reviews");
      NodeFS.mkdirSync(reviewsDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(reviewsDir, "t_r4card01.json"),
        JSON.stringify({
          card: "t_r4card01",
          board: "default",
          verdict: "fail",
          reviewer: "matt",
          owner: "t3",
          at: 1_797_870_065,
          body_sha: "sha-r4",
          submission_id: "sub-2",
          run_id: "run-shared",
          review_run_id: "rev-run-99",
          problems: ["check failed"],
        }),
      );
      const recRes = readAskReviewReceiptResult(intakeDir, "t_r4card01");
      expect(recRes.ok).toBe(true);
      if (recRes.ok) {
        expect(recRes.receipt?.submissionId).toBe("sub-2");
        expect(recRes.receipt?.runId).toBe("run-shared");
        expect(recRes.receipt?.reviewRunId).toBe("rev-run-99");
      }

      // Corrupted JSON receipt and dangling receipt symlink report unavailable error instead of silent absence.
      NodeFS.writeFileSync(NodePath.join(reviewsDir, "t_corrupt.json"), "{not-json");
      expect(readAskReviewReceiptResult(intakeDir, "t_corrupt").ok).toBe(false);
      NodeFS.symlinkSync(
        NodePath.join(root, "missing-receipt-target.json"),
        NodePath.join(reviewsDir, "t_dangling.json"),
      );
      expect(readAskReviewReceiptResult(intakeDir, "t_dangling").ok).toBe(false);

      // Non-directory board entry & dangling board symlink propagate unavailable error (never silent absence).
      const boardsDir = NodePath.join(root, "kanban", "boards");
      NodeFS.mkdirSync(boardsDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(boardsDir, "notadir"), "file-instead-of-dir");
      expect(readHermesKanbanCardByIdResult(root, "t_missing", "notadir").ok).toBe(false);
      expect(readHermesKanbanCardByIdResult(root, "t_missing").ok).toBe(false);
      expect(readHermesKanbanCardsByPrefixResult(root, "ask:t3:").ok).toBe(false);
      expect(readHermesKanbanCommentsResult(root, "notadir", "t_missing").ok).toBe(false);
      NodeFS.unlinkSync(NodePath.join(boardsDir, "notadir"));

      NodeFS.symlinkSync(
        NodePath.join(root, "nonexistent-board-dir"),
        NodePath.join(boardsDir, "danglingboard"),
      );
      expect(readHermesKanbanCardByIdResult(root, "t_missing", "danglingboard").ok).toBe(false);
      expect(readHermesKanbanCardsByPrefixResult(root, "ask:t3:").ok).toBe(false);
      NodeFS.unlinkSync(NodePath.join(boardsDir, "danglingboard"));

      // Unreadable board directory (when running non-root) reports unavailable error.
      if (typeof process.getuid !== "function" || process.getuid() !== 0) {
        const lockedBoard = NodePath.join(boardsDir, "locked");
        NodeFS.mkdirSync(lockedBoard, { recursive: true });
        NodeFS.chmodSync(lockedBoard, 0o000);
        chmodTargets.push(lockedBoard);
        expect(readHermesKanbanCardByIdResult(root, "t_missing", "locked").ok).toBe(false);
        expect(readHermesKanbanCardsByPrefixResult(root, "ask:t3:").ok).toBe(false);
        NodeFS.chmodSync(lockedBoard, 0o755);
      }

      // Dangling top-level `kanban` symlink still counts as a local store and fails closed on lookup.
      const danglingHome = NodePath.join(root, "dangling-home");
      NodeFS.mkdirSync(danglingHome, { recursive: true });
      NodeFS.symlinkSync(
        NodePath.join(root, "missing-kanban-root"),
        NodePath.join(danglingHome, "kanban"),
      );
      expect(hasLocalHermesKanbanStore(danglingHome)).toBe(true);
      expect(readHermesKanbanCardsByPrefixResult(danglingHome, "ask:t3:").ok).toBe(false);
    } finally {
      for (const dir of chmodTargets) {
        try {
          NodeFS.chmodSync(dir, 0o755);
        } catch {
          // Best-effort cleanup.
        }
      }
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
