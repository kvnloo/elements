import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { assert, describe } from "@effect/vitest";
import { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WIRE, CX, CL, nextSeq, checkNative, scenario, toolCall } from "./HandoffAsks.testkit.ts";

describe("handoff asks across model switches", () => {
  scenario("T01 steer during tool call, then switch", { holdCodex: [1] }, (a, w) =>
    Effect.gen(function* () {
      yield* a.send("ASK-A1");
      const run = yield* a.held("cx1");
      yield* toolCall(w.threadId, run);
      yield* a.steer("ASK-A2-steer", run.id);
      yield* a.release("cx1");
      yield* a.idle();
      yield* a.turn("ASK-A3", CL);
      checkNative(["ASK-A1", "ASK-A2-steer", "ASK-A3"]);
    }),
  );

  scenario("T02 steer-switch during tool call", { holdCodex: [1] }, (a, w) =>
    Effect.gen(function* () {
      yield* a.send("ASK-A1");
      const run = yield* a.held("cx1");
      yield* toolCall(w.threadId, run);
      yield* a.steer("ASK-A2-same", run.id);
      yield* a.steer("ASK-A3-switch", run.id, CL);
      yield* a.idle();
      yield* a.turn("ASK-A4", CL);
      checkNative(["ASK-A1", "ASK-A2-same", "ASK-A3-switch", "ASK-A4"]);
    }),
  );

  scenario("T03 cancel then resend same text", { holdCodex: [1] }, (a) =>
    Effect.gen(function* () {
      yield* a.send("ASK-ONE");
      yield* a.held("cx1");
      const q = yield* a.queue("do it!!!");
      yield* a.cancelQueued(q.id);
      yield* a.queue("do it!!!");
      yield* a.release("cx1");
      yield* a.idle();
      yield* a.turn("ASK-LAST", CL);
      checkNative(["ASK-ONE", "do it!!!", "ASK-LAST"]);
    }),
  );

  scenario("T04 switch twice in a row between turns", {}, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.turn("ASK-R2", CL);
      yield* a.turn("ASK-R3", CX);
      checkNative(["ASK-R1", "ASK-R2", "ASK-R3"]);
      yield* a.turn("ASK-R4", CL);
      checkNative(["ASK-R1", "ASK-R2", "ASK-R3", "ASK-R4"]);
    }),
  );

  scenario("T05 steer-switch then next turn back to first provider", { holdCodex: [2] }, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2-orig");
      const run = yield* a.held("cx2");
      yield* a.steer("ASK-R2-steer", run.id, CL);
      yield* a.idle();
      yield* a.turn("ASK-R3-back", CX);
      checkNative(["ASK-R1", "ASK-R2-orig", "ASK-R2-steer", "ASK-R3-back"]);
    }),
  );

  scenario(
    "T06 steer-switch twice on the same active run",
    { holdCodex: [1], holdClaude: [1] },
    (a) =>
      Effect.gen(function* () {
        yield* a.send("ASK-R1-orig");
        const run = yield* a.held("cx1");
        yield* a.steer("ASK-S1-toClaude", run.id, CL);
        yield* a.held("cl1");
        yield* a.steer("ASK-S2-backCodex", run.id, CX);
        yield* a.release("cl1");
        yield* a.idle();
        yield* a.turn("ASK-NEXT", CX);
        checkNative(["ASK-R1-orig", "ASK-S1-toClaude", "ASK-S2-backCodex", "ASK-NEXT"]);
      }),
  );

  scenario(
    "T07 same-provider steer after target saw thread, switch away and back",
    { holdClaude: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1", CX);
        yield* a.send("ASK-R2", CL);
        const run = yield* a.held("cl2");
        yield* a.steer("ASK-R2-steer", run.id, CL);
        yield* a.release("cl2");
        yield* a.idle();
        yield* a.turn("ASK-R3", CX);
        checkNative(["ASK-R1", "ASK-R2", "ASK-R2-steer", "ASK-R3"]);
        yield* a.turn("ASK-R4", CL);
        checkNative(["ASK-R1", "ASK-R2", "ASK-R2-steer", "ASK-R3", "ASK-R4"]);
      }),
  );

  scenario("T08 earliest asks predate /compact", {}, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-OLD-1");
      yield* a.turn("ASK-OLD-2");
      yield* a.turn("/compact");
      yield* a.turn("ASK-NEW-3");
      yield* a.turn("ASK-NEW-4", CL);
      checkNative(["ASK-OLD-1", "ASK-OLD-2", "ASK-NEW-3", "ASK-NEW-4"]);
    }),
  );

  const fidelity = [
    "  WS-lead\ttab  \n\n  inner   spaces  ",
    "WS-crlf\r\nline2\r\n",
    "U-nfc caf\u00e9",
    "U-nfd cafe\u0301",
    "U-zw a\u200bb\u00a0c\ufeff d 👨‍👩‍👧",
    "8charsOK",
    "go-x",
    "go-x ",
    "go-x\n",
  ];
  scenario("T09 unicode and whitespace byte-for-byte (inline + injected)", {}, (a) =>
    Effect.gen(function* () {
      for (const text of fidelity) yield* a.turn(text);
      const stored = (yield* a.proj()).messages.filter((m) => m.role === "user").map((m) => m.text);
      assert.deepStrictEqual(stored, fidelity, "stored text");
      yield* a.turn("LAST-ASK", CL);
      const sent = WIRE.at(-1)!.text;
      const missing = fidelity.filter((t) => !sent.includes(`]\n${t}\n\n`));
      assert.deepStrictEqual(missing, [], "inline handoff not byte-exact");
      yield* a.turn("LAST-ASK-2", CX);
    }),
  );

  scenario("T10 identical text sent twice stays twice", {}, (a) =>
    Effect.gen(function* () {
      yield* a.turn("continue!");
      yield* a.turn("continue!");
      yield* a.turn("ASK-SW", CL);
      checkNative(["continue!", "ASK-SW"], [], { "continue!": 2 });
    }),
  );

  scenario("T11 unitemized steer (PR 239) on full switch and delta switch-back", {}, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.unitemized("ASK-UNITEM-1", 1);
      yield* a.turn("ASK-R2", CL);
      checkNative(["ASK-R1", "ASK-UNITEM-1", "ASK-R2"]);
      yield* a.unitemized("ASK-UNITEM-2", 2);
      yield* a.turn("ASK-R3", CX);
      checkNative(["ASK-R1", "ASK-R2", "ASK-UNITEM-2", "ASK-R3"]);
    }),
  );

  scenario(
    "T12 unitemized steer on active run then steer-switch (PR 239)",
    { holdCodex: [1] },
    (a) =>
      Effect.gen(function* () {
        yield* a.send("ASK-R1");
        const run = yield* a.held("cx1");
        yield* a.unitemized("ASK-UNITEM", 1);
        yield* a.steer("ASK-SWITCH", run.id, CL);
        yield* a.idle();
        checkNative(["ASK-R1", "ASK-UNITEM", "ASK-SWITCH"]);
      }),
  );

  scenario(
    "T13 promote queued message into steer-switch, then switch back",
    { holdCodex: [2] },
    (a) =>
      Effect.gen(function* () {
        yield* a.turn("ASK-R1");
        yield* a.send("ASK-R2");
        const run = yield* a.held("cx2");
        const q = yield* a.queue("ASK-PROMOTED", CL);
        yield* a.promote(q.id, run.id);
        yield* a.idle();
        checkNative(["ASK-R1", "ASK-R2", "ASK-PROMOTED"]);
        yield* a.turn("ASK-R3", CL);
        checkNative(["ASK-R1", "ASK-R2", "ASK-PROMOTED", "ASK-R3"]);
      }),
  );

  scenario(
    "T14 queued cancelled never sent, queued-for-other-model, switch",
    { holdCodex: [1] },
    (a) =>
      Effect.gen(function* () {
        yield* a.send("ASK-R1");
        yield* a.held("cx1");
        const q = yield* a.queue("NEVER-SENT", CL);
        yield* a.queue("ASK-Q-KEPT", CL);
        yield* a.cancelQueued(q.id);
        yield* a.release("cx1");
        yield* a.idle();
        yield* a.turn("ASK-R9", CX);
        checkNative(["ASK-R1", "ASK-Q-KEPT", "ASK-R9"], ["NEVER-SENT"]);
        yield* a.turn("ASK-R10", CL);
        checkNative(["ASK-R1", "ASK-Q-KEPT", "ASK-R9", "ASK-R10"], ["NEVER-SENT"]);
      }),
  );

  scenario("T15 failed switch then switch back then switch again", {}, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* Ref.set(w.failStartOnce, true);
      yield* a.turn("ASK-FAILED", CL);
      yield* a.turn("ASK-R3", CX);
      checkNative(["ASK-R1", "ASK-FAILED", "ASK-R3"]);
      yield* a.turn("ASK-R4", CL);
      checkNative(["ASK-R1", "ASK-FAILED", "ASK-R3", "ASK-R4"]);
    }),
  );

  scenario("T16 rollback then switch and switch back", {}, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-KEEP");
      yield* a.turn("ROLLED-AWAY");
      yield* a.unitemized("ROLLED-UNITEM", 2);
      yield* a.rollback(1, 2);
      yield* a.turn("ASK-R3", CL);
      checkNative(["ASK-KEEP", "ASK-R3"], ["ROLLED-AWAY", "ROLLED-UNITEM"]);
    }),
  );

  scenario("T17 forked thread: ancestors kept across switch, twice", {}, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-P1");
      yield* a.unitemized("ASK-P1-unitem", 1);
      yield* a.turn("ASK-P2", CL);
      const child = ThreadId.make("thread:T17-child");
      yield* a.o.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`c:${nextSeq()}`),
        sourceThreadId: w.threadId,
        targetThreadId: child,
        sourcePoint: { type: "run", runId: (yield* a.proj()).runs[1]!.id },
        createdBy: "user",
        creationSource: "web",
      });
      yield* a.worker.drain();
      yield* a.turn("ASK-C1", CL, child);
      checkNative(["ASK-P1", "ASK-P1-unitem", "ASK-P2", "ASK-C1"]);
      yield* a.turn("ASK-C2", CX, child);
      checkNative(["ASK-P1", "ASK-P1-unitem", "ASK-P2", "ASK-C1", "ASK-C2"]);
      yield* a.turn("ASK-C3", CL, child);
      checkNative(["ASK-P1", "ASK-P1-unitem", "ASK-P2", "ASK-C1", "ASK-C2", "ASK-C3"]);
    }),
  );

  scenario("T18 restart_active with model switch then switch back", { holdCodex: [2] }, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2");
      const run = yield* a.held("cx2");
      yield* a.send("ASK-RESTART", CL, { type: "restart_active", targetRunId: run.id });
      yield* a.idle();
      checkNative(["ASK-R1", "ASK-R2", "ASK-RESTART"]);
      yield* a.turn("ASK-R9", CL);
      checkNative(["ASK-R1", "ASK-R2", "ASK-RESTART", "ASK-R9"]);
    }),
  );

  scenario(
    "T19 resume failure recovery after steer and cancelled queued",
    { holdCodex: [1] },
    (a, w) =>
      Effect.gen(function* () {
        yield* a.send("ASK-R1");
        const run = yield* a.held("cx1");
        yield* a.steer("ASK-STEER", run.id);
        const q = yield* a.queue("NEVER-SENT");
        yield* a.cancelQueued(q.id);
        yield* a.release("cx1");
        yield* a.idle();
        yield* Ref.set(w.failResumeOnce, true);
        yield* a.turn("ASK-AFTER", { ...CX, model: `${CX.model}-alt` });
        checkNative(["ASK-R1", "ASK-STEER", "ASK-AFTER"], ["NEVER-SENT"], {});
      }),
  );

  scenario("T20 long early ask stays verbatim", {}, (a) =>
    Effect.gen(function* () {
      const long = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ");
      yield* a.turn(`LONG-1 ${long}`);
      yield* a.turn(`LONG-2 ${long}`);
      yield* a.turn("ASK-SW", CL);
      checkNative([`LONG-1 ${long}`, `LONG-2 ${long}`, "ASK-SW"]);
    }),
  );

  scenario("T21 many medium asks exceed default budget", {}, (a) =>
    Effect.gen(function* () {
      const texts = Array.from(
        { length: 5 },
        (_, i) => `BIG${i} ${"lorem ipsum ".repeat(2500)}END${i}`,
      );
      for (const text of texts) yield* a.turn(text);
      yield* a.turn("ASK-SW", CL);
      const sent = WIRE.at(-1)!.text;
      const cut = texts.flatMap((t, i) => (sent.includes(t) ? [] : [i]));
      // Oversized thread: cut asks are allowed only when each one can be re-read and the handoff says so.
      if (cut.length > 0) {
        assert.include(sent, "read the history you were not given with t3_thread_read");
        for (const i of cut) assert.include(sent, `BIG${i} `);
        assert.strictEqual(sent.split("more chars cut; read item").length - 1, cut.length);
      }
    }),
  );

  scenario("T22 merge-back of fork: parent asks and child asks across switch", {}, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-P1");
      const child = ThreadId.make("thread:T22-child");
      yield* a.o.dispatch({
        type: "thread.fork",
        commandId: CommandId.make(`c:${nextSeq()}`),
        sourceThreadId: w.threadId,
        targetThreadId: child,
        sourcePoint: { type: "run", runId: (yield* a.proj()).runs[0]!.id },
        createdBy: "user",
        creationSource: "web",
      });
      yield* a.worker.drain();
      yield* a.turn("ASK-C1", CX, child);
      yield* a.o.dispatch({
        type: "thread.merge_back",
        commandId: CommandId.make(`c:${nextSeq()}`),
        sourceThreadId: child,
        targetThreadId: w.threadId,
        sourcePoint: { type: "run", runId: (yield* a.proj(child)).runs.at(-1)!.id },
        createdBy: "user",
        creationSource: "web",
      });
      yield* a.worker.drain();
      yield* a.turn("ASK-P2", CL);
      checkNative(["ASK-P1", "ASK-C1", "ASK-P2"]);
    }),
  );

  scenario("T23 interrupted run ask survives switch and switch back", { holdCodex: [2] }, (a, w) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-INT8");
      const run = yield* a.held("cx2");
      yield* a.o.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`c:${nextSeq()}`),
        threadId: w.threadId,
        runId: run.id,
      });
      yield* a.worker.drain();
      yield* a.release("cx2");
      yield* a.idle();
      yield* a.turn("ASK-R3", CL);
      checkNative(["ASK-R1", "ASK-INT8", "ASK-R3"]);
      yield* a.turn("ASK-R4", CX);
      checkNative(["ASK-R1", "ASK-INT8", "ASK-R3", "ASK-R4"]);
    }),
  );

  scenario("T24 control: ordinary A-B-A-B without steer has no duplicates", {}, (a) =>
    Effect.gen(function* () {
      for (const [text, model] of [
        ["ASK-1", CX],
        ["ASK-2", CL],
        ["ASK-3", CX],
        ["ASK-4", CL],
        ["ASK-5", CX],
      ] as const) {
        yield* a.turn(text, model);
      }
      checkNative(["ASK-1", "ASK-2", "ASK-3", "ASK-4", "ASK-5"]);
    }),
  );

  scenario("T25 restart_active switch then back to first provider", { holdCodex: [2] }, (a) =>
    Effect.gen(function* () {
      yield* a.turn("ASK-R1");
      yield* a.send("ASK-R2");
      const run = yield* a.held("cx2");
      yield* a.send("ASK-RESTART", CL, { type: "restart_active", targetRunId: run.id });
      yield* a.idle();
      yield* a.turn("ASK-BACK", CX);
      checkNative(["ASK-R1", "ASK-R2", "ASK-RESTART", "ASK-BACK"]);
    }),
  );

  scenario("T26 8-char ask live on codex, one steer-switch, back", { holdCodex: [1] }, (a) =>
    Effect.gen(function* () {
      yield* a.send("8charsOK");
      const run = yield* a.held("cx1");
      yield* a.steer("to-claud", run.id, CL);
      yield* a.idle();
      yield* a.turn("back-cdx", CX);
      checkNative(["8charsOK", "to-claud", "back-cdx"]);
    }),
  );
});
