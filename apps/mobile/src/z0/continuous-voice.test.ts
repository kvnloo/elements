import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ContinuousVoice,
  UNATTACHED_NOTE,
  VoiceAccessDenied,
  type VoiceIO,
  type VoicePeer,
  type VoiceState,
} from "./continuous-voice";
import { registerZ0ActionEnv } from "./actions/z0Action";

interface Call {
  path: string;
  body?: unknown;
}

const BIDI_MINT = { session_id: "s1", transport: "bidi", model: "gpt-live-1-codex" };

function harness(
  overrides: {
    inbox?: (cursor: number) => unknown;
    mint?: unknown;
    mintFails?: (body: Record<string, unknown>) => unknown;
  } = {},
) {
  const calls: Call[] = [];
  const sent: Record<string, unknown>[] = [];
  const states: VoiceState[] = [];
  const captions: [string, string, boolean][] = [];
  let emit: (raw: string) => void = () => {};
  let ready: () => void = () => {};
  let lost: () => void = () => {};
  let closed = false;
  const peer: VoicePeer = {
    offer: async () => "v=0 offer",
    answer: async () => {},
    mute: () => {},
    send: (event) => void sent.push(event as Record<string, unknown>),
    close: () => {
      closed = true;
    },
  };
  const io: VoiceIO = {
    request: async (path, body) => {
      calls.push({ path, body });
      if (path === "/v1/realtime/session") {
        const failure = overrides.mintFails?.(body as Record<string, unknown>);
        if (failure) throw failure;
        return overrides.mint ?? { session_id: "s1", value: "secret", transport: "realtime" };
      }
      if (path === "provider:answer") return "v=0 answer";
      if (path === "/v1/live/calls") return { sdp: "v=0 bidi answer", call_id: "rtc_1" };
      if (path.startsWith("/v1/inbox"))
        return (
          overrides.inbox?.(Number(path.split("=")[1])) ?? {
            messages: [],
            after: 0,
            has_more: false,
          }
        );
      if (path === "/v1/tools/ask_z0")
        return { ok: true, id: "d1", status: "working", say: "", speech: "silent" };
      return { ok: true };
    },
    peer: async (event, onReady, onLost) => {
      emit = event;
      ready = onReady;
      lost = onLost;
      return peer;
    },
    changed: (state) => void states.push(state),
    caption: (role, text, final) => void captions.push([role, text, final]),
  };
  const voice = new ContinuousVoice(io);
  const say = (event: object) => emit(JSON.stringify(event));
  return {
    voice,
    calls,
    sent,
    states,
    captions,
    say,
    ready: () => ready(),
    lose: () => lost(),
    isClosed: () => closed,
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("ContinuousVoice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("mints as t3code, signals the provider with the minted secret and goes live on ready", async () => {
    const h = harness();
    await h.voice.start({ screen: "thread" });
    h.ready();
    const mint = h.calls.find((call) => call.path === "/v1/realtime/session")?.body as Record<
      string,
      unknown
    >;
    expect(mint.client).toBe("t3code");
    expect(mint.transports).toEqual(["bidi", "realtime"]);
    expect(mint.context).toEqual({ app: "com.t3tools.t3code", screen: "thread" });
    expect(h.calls.find((call) => call.path === "provider:answer")?.body).toEqual({
      sdp: "v=0 offer",
      secret: "secret",
    });
    expect(h.voice.state.phase).toBe("listening");
    expect(h.voice.state.brokerSessionId).toBe("s1");
    await h.voice.stop();
  });

  it("discards the historical inbox backlog across pages before the mic goes live", async () => {
    const pages = new Map<number, unknown>([
      [
        0,
        {
          messages: [{ id: 1, say: "old", params: {}, session_id: "s1" }],
          after: 5,
          has_more: true,
        },
      ],
      [
        5,
        {
          messages: [{ id: 6, say: "older", params: {}, session_id: "s1" }],
          after: 9,
          has_more: false,
        },
      ],
    ]);
    const h = harness({ inbox: (cursor) => pages.get(cursor) });
    await h.voice.start();
    h.ready();
    await flush();
    expect(
      h.calls.filter((call) => call.path.startsWith("/v1/inbox")).map((call) => call.path),
    ).toEqual(["/v1/inbox?after=0", "/v1/inbox?after=5"]);
    expect(h.sent.some((event) => event.type === "response.create")).toBe(false);
    await h.voice.stop();
  });

  it("dispatches a final transcript once through ask_z0 and speaks the lane's inbox answer as data", async () => {
    let answered = false;
    const h = harness({
      inbox: (cursor) =>
        cursor >= 1 || !answered
          ? { messages: [], after: cursor, has_more: false }
          : {
              messages: [
                {
                  id: 1,
                  say: "It is 3pm.",
                  action: null,
                  params: { lane: "fast", call_id: "item-1" },
                  session_id: "s1",
                },
              ],
              after: 1,
              has_more: false,
            },
    });
    await h.voice.start();
    h.ready();
    h.say({ type: "input_audio_buffer.speech_started" });
    h.say({
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "item-1",
      transcript: "what time is it",
    });
    await flush();
    const ask = h.calls.filter((call) => call.path === "/v1/tools/ask_z0");
    expect(ask).toHaveLength(1);
    expect(ask[0]?.body).toEqual({
      session_id: "s1",
      call_id: "item-1",
      arguments: { question: "what time is it" },
    });
    answered = true;
    await vi.advanceTimersByTimeAsync(300);
    const item = h.sent.find((event) => event.type === "conversation.item.create") as {
      item: { role: string; content: { text: string }[] };
    };
    expect(item.item.role).toBe("system");
    expect(item.item.content[0]?.text).toContain(JSON.stringify("It is 3pm."));
    expect(h.sent.at(-1)).toEqual({ type: "response.create", response: { tool_choice: "none" } });
    expect(h.voice.state.routes?.[0]?.lane).toBe("fast");
    await h.voice.stop();
  });

  it("ignores inbox items from other sessions and silent items", async () => {
    let on = false;
    const h = harness({
      inbox: (cursor) =>
        on && cursor === 0
          ? {
              messages: [
                { id: 1, say: "other call", params: {}, session_id: "s2" },
                { id: 2, say: "quiet", params: { silent: true }, session_id: "s1" },
              ],
              after: 2,
              has_more: false,
            }
          : { messages: [], after: cursor, has_more: false },
    });
    await h.voice.start();
    h.ready();
    on = true;
    await vi.advanceTimersByTimeAsync(2100);
    expect(h.sent.some((event) => event.type === "response.create")).toBe(false);
    await h.voice.stop();
  });

  it("hangup closes the peer first, then cancels work and ends the session", async () => {
    const h = harness();
    await h.voice.start();
    h.ready();
    await h.voice.stop();
    expect(h.isClosed()).toBe(true);
    const tail = h.calls.slice(-2).map((call) => call.path);
    expect(tail).toEqual(["/v1/tools/cancel_work", "/v1/sessions/s1/end"]);
    expect(h.voice.state.phase).toBe("idle");
  });

  it("an unsupported mint is an error with no transport fallback", async () => {
    const h = harness({ mint: { session_id: "s1", transport: "carrier-pigeon" } });
    await h.voice.start();
    expect(h.voice.state.phase).toBe("error");
    expect(h.calls.some((call) => call.path === "provider:answer")).toBe(false);
  });

  it("losing the data channel stops the call with a reconnect note", async () => {
    const h = harness();
    await h.voice.start();
    h.ready();
    h.lose();
    await flush();
    expect(h.voice.state.phase).toBe("error");
    expect(h.voice.state.note).toMatch(/disconnected/i);
  });
});

describe("ContinuousVoice on Frameless Bidi", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("signals through the broker with no provider secret and never sends Realtime-only events", async () => {
    const h = harness({ mint: BIDI_MINT });
    await h.voice.start();
    h.ready();
    expect(h.calls.find((call) => call.path === "/v1/live/calls")?.body).toEqual({
      session_id: "s1",
      sdp: "v=0 offer",
    });
    expect(h.calls.some((call) => call.path === "provider:answer")).toBe(false);
    expect(h.voice.state).toMatchObject({
      phase: "listening",
      transport: "bidi",
      model: "gpt-live-1-codex",
      brokerSessionId: "s1",
    });
    h.voice.mute(true);
    h.voice.mute(false);
    const types = h.sent.map((event) => event.type);
    expect(types).not.toContain("session.update");
    expect(types).not.toContain("input_audio_buffer.clear");
    await h.voice.stop();
  });

  it("drives the orb, captions and lines from bidi turns without dispatching work itself", async () => {
    const h = harness({ mint: BIDI_MINT });
    const { captions } = h;
    await h.voice.start();
    h.ready();
    // Order recorded from gpt-live-1-codex on Studio: each role's first chunks precede its
    // turn.created, which repeats only the first one, and the reply starts before the user turn closes.
    h.say({ type: "input_transcript.added", item: { text: "open" } });
    h.say({ type: "turn.created", turn: { id: "u1", role: "user", transcript: "open" } });
    expect(h.voice.state.phase).toBe("hearing");
    h.say({ type: "input_transcript.added", item: { text: " settings" } });
    h.say({ type: "delegation.created", item: { id: "d1", type: "delegation", target: "client" } });
    h.say({ type: "output_transcript.added", item: { text: "Sure," } });
    h.say({ type: "turn.done", turn: { id: "u1", role: "user", transcript: "open settings" } });
    expect(h.voice.state.phase).toBe("speaking");
    h.say({ type: "turn.created", turn: { id: "a1", role: "assistant", transcript: " " } });
    h.say({ type: "output_transcript.added", item: { text: " on it." } });
    expect(captions).toContainEqual(["assistant", "Sure, on it.", false]);
    h.say({ type: "turn.done", turn: { id: "a1", role: "assistant", transcript: "Sure, on it." } });
    // The delegated work is still running, so the orb thinks rather than listens.
    expect(h.voice.state.phase).toBe("thinking");
    h.say({ type: "delegation.context.appended", delegation_item_id: "d1" });
    h.say({ type: "output_transcript.added", item: { text: "Settings" } });
    h.say({ type: "turn.created", turn: { id: "a2", role: "assistant", transcript: "Settings" } });
    h.say({ type: "output_transcript.added", item: { text: " are open." } });
    h.say({
      type: "turn.done",
      turn: { id: "a2", role: "assistant", transcript: "Settings are open." },
    });
    await flush();
    expect(h.voice.state.phase).toBe("listening");
    expect(h.voice.state.lines?.map((line) => [line.role, line.text])).toEqual([
      ["user", "open settings"],
      ["assistant", "Sure, on it."],
      ["assistant", "Settings are open."],
    ]);
    expect(captions).toContainEqual(["user", "open settings", false]);
    expect(captions).toContainEqual(["assistant", "Settings are open.", false]);
    expect(captions).toContainEqual(["assistant", "Settings are open.", true]);
    // The broker owns delegation and records bidi transcripts from its sideband.
    expect(h.calls.some((call) => call.path === "/v1/tools/ask_z0")).toBe(false);
    const posted = h.calls
      .filter((call) => call.path === "/v1/events")
      .map((call) => (call.body as { type: string }[])[0]?.type);
    expect(posted.filter((type) => type !== "floor")).toEqual([]);
    await h.voice.stop();
  });

  it("runs a declared Z0Action from the inbox, posts tool_result, and leaves `say` to the broker", async () => {
    let on = false;
    const h = harness({
      mint: BIDI_MINT,
      inbox: (cursor) =>
        on && cursor === 0
          ? {
              messages: [
                {
                  id: 7,
                  say: "",
                  action: "z0_set_driving_mode",
                  params: { on: false },
                  session_id: "s1",
                },
                { id: 8, say: "", action: "rm_rf", params: {}, session_id: "s1" },
                { id: 9, say: "Done, the build passed.", params: {}, session_id: "s1" },
              ],
              after: 9,
              has_more: false,
            }
          : { messages: [], after: cursor, has_more: false },
    });
    const unregister = registerZ0ActionEnv({
      setThemeMode: () => {},
      setWindowGlass: () => {},
      setBlurStrength: () => {},
      navigate: () => {},
    });
    await h.voice.start();
    h.ready();
    on = true;
    await vi.advanceTimersByTimeAsync(1100);
    unregister();
    const results = h.calls
      .filter((call) => call.path === "/v1/events")
      .map((call) => (call.body as { type: string; data: Record<string, unknown> }[])[0])
      .filter((event) => event?.type === "tool_result");
    expect(results.map((event) => [event?.type, event?.data.id, event?.data.success])).toEqual([
      ["tool_result", 7, true],
      ["tool_result", 8, false],
    ]);
    expect(results[0]?.data.result).toMatchObject({ ok: true });
    expect(h.sent.some((event) => event.type === "response.create")).toBe(false);
    await h.voice.stop();
  });

  it("retries an unknown T3 thread once unattached, keeping the rest of the context", async () => {
    const h = harness({
      mint: BIDI_MINT,
      mintFails: (body) =>
        "t3_target" in (body.context as object)
          ? VoiceAccessDenied.of("attached T3 thread not found")
          : undefined,
    });
    await h.voice.start({
      t3_target: { thread_id: "gone" },
      project: "elements",
      thread_title: "Bidi",
      recent_messages: ["hi"],
    });
    h.ready();
    const mints = h.calls.filter((call) => call.path === "/v1/realtime/session");
    expect(mints).toHaveLength(2);
    expect((mints[1]!.body as { context: object }).context).toEqual({
      app: "com.t3tools.t3code",
      project: "elements",
      thread_title: "Bidi",
      recent_messages: ["hi"],
    });
    expect(h.voice.state.phase).toBe("listening");
    expect(h.voice.state.note).toBe(UNATTACHED_NOTE);
    await h.voice.stop();
  });

  it("does not retry other mint rejections", async () => {
    const h = harness({ mintFails: () => VoiceAccessDenied.of("lanes preset unknown") });
    await h.voice.start({ t3_target: { thread_id: "t1" } });
    expect(h.calls.filter((call) => call.path === "/v1/realtime/session")).toHaveLength(1);
    expect(h.voice.state.phase).toBe("error");
    expect(h.voice.state.note).toBe("lanes preset unknown");
  });
});
