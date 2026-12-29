import { MessageId } from "@t3tools/contracts/baseSchemas";
import { claudeDroppedSteers, claudeResumeSessionAt } from "./Adapters/ClaudeAdapter.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { assert, describe } from "@effect/vitest";
import { CommandId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  WIRE,
  CX,
  CL,
  nextSeq,
  hits,
  checkNative,
  scenario,
  threadReader,
} from "./HandoffAsks.testkit.ts";

/** Count of each ask in what native thread `native` got at WIRE index >= from. */
const gotSince = (from: number, x: string) =>
  hits(
    WIRE.slice(from)
      .map((e) => e.text)
      .join("\n\u0000\n"),
    x,
  ).length;

describe("handoff asks, adversarial", () => {
  for (const mode of ["truncates", "replaces_native_thread"] as const) {
    scenario(
      `A1${mode[0]} rollback of a steer-switched run while first provider active (${mode})`,
      { holdCodex: [3], rollbackMode: mode },
      (a) =>
        Effect.gen(function* () {
          yield* a.turn("ASK-R1");
          yield* a.turn("ASK-R2-claude", CL);
          yield* a.send("ASK-R3-orig");
          const run = yield* a.held("cx3");
          yield* a.steer("ASK-R3-steer", run.id, CL);
          yield* a.idle();
          yield* a.turn("ASK-R4-back", CX);
          // Pre-existing limit, also on base: the rollback is refused while the first provider is
          // active, so there is no handoff to check yet.
          const refused = yield* Effect.flip(a.rollback(2, 3));
          assert.include(String(refused), "checkpoint.rollback");
        }),
    );
  }

  scenario(
    "A2 rollback of steer-switched run while second provider active",
    { holdCodex: [3] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.turn("ASK-R2-claude", CL);
        yield* a.send("ASK-R3-orig");
        const run = yield* a.held("cx3");
        yield* a.steer("ASK-R3-steer", run.id, CL);
        yield* a.idle();
        yield* a.rollback(2, 3);
        const mark = WIRE.length;
        yield* a.turn("ASK-R4", CX);
        assert.equal(
          gotSince(mark, "ASK-R3-orig") + gotSince(mark, "ASK-R3-steer"),
          0,
          "rolled-back not resent",
        );
      }),
  );

  scenario(
    "A3 steer-switch, Claude start fails, retry Claude then back",
    { holdCodex: [2] },
    (a, w) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.send("ASK-R2-orig");
        const run = yield* a.held("cx2");
        yield* Ref.set(w.failStartOnce, true);
        yield* a.steer("ASK-R2-steer", run.id, CL);
        yield* a.idle();
        yield* a.turn("ASK-R3", CL);
        checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-R3"]);
        yield* a.turn("ASK-R4", CX);
        checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-R3", "ASK-R4"]);
      }),
  );

  scenario(
    "A4 message queued for first provider during the switched turn",
    { holdCodex: [2], holdClaude: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.send("ASK-R2-orig");
        const run = yield* a.held("cx2");
        yield* a.steer("ASK-R2-steer", run.id, CL);
        yield* a.held("cl2");
        yield* a.queue("ASK-Q-back", CX);
        yield* a.release("cl2");
        yield* a.idle();
        checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-Q-back"]);
      }),
  );

  scenario("A5 three switches on one active run", { holdCodex: [1], holdClaude: [1] }, (a) =>
    Effect.gen(function* () {
      yield* a.send("ASK-orig");
      const run = yield* a.held("cx1");
      yield* a.steer("ASK-S1", run.id, CL);
      yield* a.held("cl1");
      yield* a.steer("ASK-S2", run.id, CX);
      yield* a.release("cl1");
      yield* a.idle();
      yield* a.turn("ASK-N1", CL);
      checkNative(["ASK-orig", "ASK-S1", "ASK-S2", "ASK-N1"]);
      yield* a.turn("ASK-N2", CX);
      checkNative(["ASK-orig", "ASK-S1", "ASK-S2", "ASK-N1", "ASK-N2"]);
    }),
  );

  scenario(
    "A6 codex drops the prompt on immediate steer-switch, then back",
    { holdCodex: [2], dropCodex: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.send("ASK-R2-orig");
        const run = yield* a.held("cx2");
        yield* a.steer("ASK-R2-steer", run.id, CL);
        yield* a.idle();
        yield* a.turn("ASK-R3", CX);
        // 2x on the wire: the dropped original plus one resend.
        checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-R3"], [], { "ASK-R2-orig": 2 });
      }),
  );

  scenario("A7 resume failure on the switch back after steer-switch", { holdCodex: [2] }, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2-orig");
      const run = yield* a.held("cx2");
      yield* a.steer("ASK-R2-steer", run.id, CL);
      yield* a.idle();
      yield* Ref.set(w.failResumeOnce, true);
      yield* a.turn("ASK-R3", CX);
      checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-R3"]);
    }),
  );

  scenario("A8 fork at a steer-switched run", { holdCodex: [2] }, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2-orig");
      const run = yield* a.held("cx2");
      yield* a.steer("ASK-R2-steer", run.id, CL);
      yield* a.idle();
      const child = ThreadId.make("thread:A8-child");
      yield* a.o.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`c:${nextSeq()}`),
        sourceThreadId: w.threadId,
        targetThreadId: child,
        sourcePoint: { type: "run", runId: run.id },
        createdBy: "user",
        creationSource: "web",
      });
      yield* a.worker.drain();
      yield* a.turn("ASK-C1", CX, child);
      checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-C1"]);
      yield* a.turn("ASK-parent-after-fork");
      const read = yield* threadReader(child);
      const inherited = yield* read({ threadId: w.threadId, view: "asks" });
      assert.deepStrictEqual(
        inherited.items.map((item) => item.text),
        ["ASK-R1", "ASK-R2-orig", "ASK-R2-steer"],
      );
    }),
  );

  // Itemized (ordinary) long history: cut markers must resolve, omitted asks must be named.
  scenario("A12 260+ ordinary turns over budget", {}, (a, w) =>
    Effect.gen(function* () {
      for (let i = 0; i < 40; i++)
        yield* a.turn(`ORD-${String(i).padStart(3, "0")} ${"z".repeat(6000)} END`);
      const mark = WIRE.length;
      yield* a.turn("ASK-switch", CL);
      const sent = WIRE.slice(mark)
        .map((e) => e.text)
        .join("\n");
      const read = yield* threadReader(w.threadId);
      const named = [...sent.matchAll(/read item (\S+) with t3_thread_read/g)].map((m) => m[1]!);
      for (const itemId of named) {
        const page = yield* read({ threadId: w.threadId, itemId: TurnItemId.make(itemId) });
        assert.equal(page.items.length, 1, `cut marker ${itemId} reads nothing`);
      }
      const all: string[] = [];
      let afterPosition = -1;
      for (;;) {
        const page = yield* read({ threadId: w.threadId, view: "asks", afterPosition, limit: 100 });
        all.push(...page.items.map((item) => item.text ?? ""));
        if (!page.hasMore) break;
        afterPosition = page.nextPosition!;
      }
      assert.equal(all.filter((text) => text.startsWith("ORD-")).length, 40);
    }),
  );

  scenario(
    "A13 the asks view stops at /clear and leaves out queued messages",
    { holdCodex: [4] },
    (a, w) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-before-clear");
        yield* a.o.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`c:${nextSeq()}`),
          threadId: w.threadId,
          messageId: MessageId.make(`m:${nextSeq()}`),
          text: "ASK-clear",
          attachments: [],
          modelSelection: CX,
          dispatchMode: { type: "start_immediately" },
          freshContext: true,
          createdBy: "user",
          creationSource: "web",
        });
        yield* a.idle();
        yield* a.turn("ASK-after");
        yield* a.send("ASK-running");
        yield* a.held("cx4");
        yield* a.queue("ASK-queued");
        const read = yield* threadReader(w.threadId);
        const page = yield* read({ threadId: w.threadId, view: "asks" });
        assert.deepStrictEqual(
          page.items.map((item) => item.text),
          ["ASK-clear", "ASK-after", "ASK-running"],
        );
      }),
  );

  scenario(
    "E1 320 ordinary turns: every ask is carried or readable",
    {},
    (a, w) =>
      Effect.gen(function* () {
        const asks = Array.from(
          { length: 320 },
          (_, i) => `ORD-${String(i).padStart(4, "0")} ${"z".repeat(150)} END`,
        );
        for (const ask of asks) yield* a.turn(ask);
        const mark = WIRE.length;
        yield* a.turn("ASK-switch", CL);
        const sent = WIRE.slice(mark)
          .map((e) => e.text)
          .join("\n");
        const read = yield* threadReader(w.threadId);
        const fetched = new Set<string>();
        let afterPosition = -1;
        for (;;) {
          const page = yield* read({
            threadId: w.threadId,
            view: "asks",
            afterPosition,
            limit: 100,
          });
          for (const item of page.items) fetched.add(item.text ?? "");
          if (!page.hasMore) break;
          afterPosition = page.nextPosition!;
        }
        assert.deepStrictEqual(
          asks.filter((ask) => !sent.includes(ask) && !fetched.has(ask)),
          [],
        );
      }),
    240_000,
  );

  const oversize = (name: string, count: number, pad: number) =>
    scenario(name, {}, (a, w) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-first");
        const asks: string[] = [];
        for (let i = 0; i < count; i++) {
          const ask = `BULK-${String(i).padStart(4, "0")} ${"y".repeat(pad)} END`;
          yield* a.unitemized(ask, 1);
          asks.push(ask);
        }
        const mark = WIRE.length;
        yield* a.turn("ASK-switch", CL);
        const sent = WIRE.slice(mark)
          .map((e) => e.text)
          .join("\n");
        assert.isBelow(asks.filter((ask) => sent.includes(ask)).length, asks.length);
        const read = yield* threadReader(w.threadId);
        const fetched: string[] = [];
        // Follow the call exactly as the handoff spells it.
        const calls = [
          ...sent.matchAll(
            /t3_thread_read\(\{threadId:"([^"]+)",view:"asks",afterPosition:-1\}\)/g,
          ),
        ];
        const cuts = [...sent.matchAll(/read item (\S+) with t3_thread_read/g)];
        assert.isAbove(calls.length + cuts.length, 0, "nothing names a read");
        for (const [, threadId] of calls) {
          let afterPosition = -1;
          for (;;) {
            const page = yield* read({
              threadId: ThreadId.make(threadId!),
              view: "asks",
              afterPosition,
              limit: 50,
            });
            fetched.push(...page.items.map((item) => item.text ?? ""));
            if (!page.hasMore) break;
            afterPosition = page.nextPosition!;
          }
        }
        for (const [, itemId] of cuts) {
          const page = yield* read({
            threadId: w.threadId,
            itemId: TurnItemId.make(itemId!),
          });
          assert.equal(page.items.length, 1, `cut marker ${itemId} reads nothing`);
          // One reply caps the text; follow nextTextOffset to the end.
          let text = page.items[0]!.text!;
          let textOffset = page.items[0]!.nextTextOffset;
          while (textOffset !== undefined && textOffset !== null) {
            const rest = yield* read({
              threadId: w.threadId,
              itemId: TurnItemId.make(itemId!),
              textOffset,
            });
            text += rest.items[0]!.text!;
            textOffset = rest.items[0]!.nextTextOffset;
          }
          fetched.push(text);
        }
        const lost = asks.filter((ask) => !sent.includes(ask) && !fetched.includes(ask));
        assert.equal(lost.length, 0, "asks neither carried nor readable");
      }),
    );
  oversize("A10 500 short asks over budget", 500, 150);
  oversize("A11 long steers without turn items are cut", 6, 30000);

  scenario("B1 claude absorbs a steer, run switches away, then back", { holdClaude: [2] }, (a) =>
    Effect.gen(function* () {
      // Claude adapter: Stop closes the query; reopening resumes BEFORE a trailing queued_command steer.
      const h = (uuid: string, type: "user" | "assistant", text: string) => ({
        uuid,
        type,
        message: { content: [{ type: "text", text }] },
      });
      const history = [
        h("prompt", "user", "ASK-R2-orig"),
        h("reply", "assistant", "working"),
        { ...h("steer", "user", "ASK-R2-steer"), isQueuedCommand: true },
        h("stop", "user", "[Request interrupted by user]"),
      ] as never;
      const resumeAt = claudeResumeSessionAt(history);
      assert.equal(resumeAt, "reply", "native Claude history after resume excludes the steer");
      yield* a.turn("ASK-R1", CL);
      yield* a.send("ASK-R2-orig", CL);
      const run = yield* a.held("cl2");
      yield* a.steer("ASK-R2-steer", run.id, CL);
      yield* a.send("ASK-R2-switch", CX, { type: "restart_active", targetRunId: run.id });
      yield* a.worker.drain();
      yield* a.idle();
      const mark = WIRE.length;
      yield* a.turn("ASK-R3-back", CL);
      const sent = WIRE.slice(mark)
        .map((e) => e.text)
        .join("\n");
      // The adapter resends it from native history (ClaudeAgentSdkQueryRunner.test.ts); a handoff
      // copy here would make two.
      assert.deepStrictEqual(claudeDroppedSteers(history, resumeAt), ["ASK-R2-steer"]);
      assert.equal(hits(sent, "ASK-R2-steer").length, 0);
    }),
  );

  scenario(
    "D1 ask without turn item on a steer-switched run is sent once on the way back",
    { holdCodex: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.send("ASK-R2-orig");
        const run = yield* a.held("cx2");
        yield* a.unitemized("ASK-R2-itemless", 2);
        yield* a.steer("ASK-R2-switch", run.id, CL);
        yield* a.idle();
        const mark = WIRE.length;
        yield* a.turn("ASK-R3", CX);
        assert.equal(gotSince(mark, "ASK-R2-itemless"), 1);
      }),
  );

  // D1 above never delivers its ask natively. A duplicate would need a natively delivered ask with
  // no turn item; a steer writes both in one command, so the turn item holds it back.
  scenario("D2 native steer on a steer-switched run is not sent again", { holdCodex: [2] }, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2-orig");
      const run = yield* a.held("cx2");
      yield* a.steer("ASK-R2-native", run.id, CX);
      yield* a.steer("ASK-R2-switch", run.id, CL);
      yield* a.idle();
      const mark = WIRE.length;
      yield* a.turn("ASK-R3", CX);
      assert.equal(gotSince(mark, "ASK-R2-native"), 0);
      checkNative(["ASK-R2-native"]);
    }),
  );

  scenario(
    "D3 retry handoff carries runless feedback submitted after prior delivery and skips earlier runless asks",
    { failCodex: [2], dropCodex: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        const p1 = yield* a.proj();
        const r1At = p1.runs.find((r) => r.ordinal === 1)!.completedAt!;
        const deliveredAt = p1.providerTurns.reduce((latest, turn) => {
          const ts = turn.completedAt ?? turn.startedAt;
          return ts !== null && DateTime.toEpochMillis(ts) > DateTime.toEpochMillis(latest)
            ? ts
            : latest;
        }, r1At);
        yield* a.runless("FB-PRE", DateTime.subtract(deliveredAt, { seconds: 10 }));
        yield* a.runless("FB-POST", DateTime.add(deliveredAt, { milliseconds: 1 }));
        yield* a.turn("ASK-R2-dropped");
        const mark = WIRE.length;
        yield* a.turn("ASK-R3-retry");
        assert.equal(gotSince(mark, "ASK-R2-dropped"), 1);
        assert.equal(gotSince(mark, "FB-POST"), 1);
        assert.equal(gotSince(mark, "FB-PRE"), 0);
      }),
  );

  scenario(
    "D4 inline-only deferred slash command does not discard runless feedback before retry handoff",
    { failClaude: [2], dropClaude: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1", CL);
        const p1 = yield* a.proj();
        const r1At = p1.runs.find((r) => r.ordinal === 1)!.completedAt!;
        const deliveredAt = p1.providerTurns.reduce((latest, turn) => {
          const ts = turn.completedAt ?? turn.startedAt;
          return ts !== null && DateTime.toEpochMillis(ts) > DateTime.toEpochMillis(latest)
            ? ts
            : latest;
        }, r1At);
        yield* a.runless("FB-PRE", DateTime.subtract(deliveredAt, { seconds: 10 }));
        yield* a.runless("FB-POST", DateTime.add(deliveredAt, { milliseconds: 1 }));
        yield* a.turn("ASK-R2-dropped", CL);
        // Deferred slash command runs on inline-only Claude without persisting inline history.
        yield* a.turn("/status", CL);
        const mark = WIRE.length;
        yield* a.turn("ASK-R4-ordinary", CL);
        assert.equal(gotSince(mark, "ASK-R2-dropped"), 1);
        assert.equal(gotSince(mark, "FB-POST"), 1);
        assert.equal(gotSince(mark, "FB-PRE"), 0);
      }),
  );

  scenario(
    "D5 deferred slash command on inline-only provider does not advance switch-back runless watermark",
    {},
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1", CL);
        yield* a.turn("ASK-R2", CX);
        const p2 = yield* a.proj();
        const r2At = p2.runs.find((r) => r.ordinal === 2)!.completedAt!;
        yield* a.runless("FB-BETWEEN", DateTime.add(r2At, { milliseconds: 1 }));
        // Switch back to inline-only Claude with a deferred slash command (handoff stays pending).
        yield* a.turn("/status", CL);
        yield* a.turn("ASK-R4", CX);
        const p4 = yield* a.proj();
        const r4At = p4.runs.find((r) => r.ordinal === 4)!.completedAt!;
        yield* a.runless("FB-AFTER-SLASH", DateTime.add(r4At, { milliseconds: 1 }));
        const mark = WIRE.length;
        yield* a.turn("ASK-R5-back", CL);
        assert.equal(gotSince(mark, "FB-BETWEEN"), 1);
        assert.equal(gotSince(mark, "FB-AFTER-SLASH"), 1);
      }),
  );
});
