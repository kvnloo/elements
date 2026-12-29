import { assert, it } from "@effect/vitest";
import { MessageId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2HistoricalMessage } from "@t3tools/contracts/orchestrationV2";

import { selectHistory } from "./handoffBudget.ts";

const ask = (index: number): OrchestrationV2HistoricalMessage => ({
  role: "user",
  kind: "user_message",
  createdBy: "user",
  text: `ASK-${String(index).padStart(4, "0")} ${"y".repeat(150)}`,
  threadId: ThreadId.make("thread:t"),
  runId: RunId.make(`run:${index}`),
  itemId: TurnItemId.make(`turn-item:message:m${index}`),
  messageId: MessageId.make(`m${index}`),
  providerThreadId: null,
  status: "completed",
});

it("names every omitted ask with one read call, however many there are", () => {
  const messages = Array.from({ length: 400 }, (_, index) => ask(index));
  const selected = selectHistory({ messages, coverage: "c", budget: 80_000 });

  assert.isAbove(selected.omittedItems, 20);
  assert.deepStrictEqual(selected.omittedAskThreadIds, ["thread:t"]);
  assert.include(
    selected.context,
    't3_thread_read({threadId:"thread:t",view:"asks",afterPosition:-1})',
  );
});

it("says nothing about omitted asks when they all fit", () => {
  const selected = selectHistory({ messages: [ask(0)], coverage: "c", budget: 80_000 });

  assert.deepStrictEqual(selected.omittedAskThreadIds, []);
  assert.notInclude(selected.context, 'view:"asks"');
  assert.include(selected.context, "Every user message in the covered range is included");
});

it("keeps the read call when an earlier handoff already left asks out", () => {
  const selected = selectHistory({
    messages: [ask(0)],
    omittedAskThreadIds: [ThreadId.make("thread:earlier")],
    coverage: "c",
    budget: 80_000,
  });

  assert.include(selected.context, 't3_thread_read({threadId:"thread:earlier"');
});

it("cuts a single oversized user ask to fit the ledger share instead of dropping it", () => {
  const hugeAsk: OrchestrationV2HistoricalMessage = {
    ...ask(0),
    text: `ASK-0000 ${"z".repeat(40_000)}`,
  };
  const selected = selectHistory({ messages: [hugeAsk], coverage: "c", budget: 20_000 });

  assert.equal(selected.messages.length, 1);
  assert.deepStrictEqual(selected.omittedAskThreadIds, []);
  assert.include(selected.messages[0]!.text, "ASK-0000");
});
