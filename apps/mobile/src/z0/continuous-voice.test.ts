import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ContinuousVoice, type VoiceIO, type VoicePeer, type VoiceState } from "./continuous-voice";

interface Call {
  path: string;
  body?: unknown;
}

function harness(
  overrides: {
    inbox?: (cursor: number) => unknown;
    mint?: unknown;
    outboundPackets?: () => Promise<number | undefined>;
  } = {},
) {
  const calls: Call[] = [];
  const sent: Record<string, unknown>[] = [];
  const states: VoiceState[] = [];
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
    ...(overrides.outboundPackets ? { outboundPackets: overrides.outboundPackets } : {}),
  };
  const io: VoiceIO = {
    request: async (path, body) => {
      calls.push({ path, body });
      if (path === "/v1/realtime/session")
        return overrides.mint ?? { session_id: "s1", value: "secret", transport: "realtime" };
      if (path === "provider:answer") return "v=0 answer";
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
  };
  const voice = new ContinuousVoice(io);
  const say = (event: object) => emit(JSON.stringify(event));
  return {
    voice,
    calls,
    sent,
    states,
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
    expect(mint.transports).toEqual(["realtime"]);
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
    const h = harness({ mint: { session_id: "s1", transport: "bidi" } });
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

  it("executes declared z0_* phone actions from the broker inbox and refuses unknown ones", async () => {
    const { registerZ0ActionEnv } = await import("./actions/z0Action");
    const { clearEphemeralPalette, ephemeralPaletteStore } =
      await import("./actions/ephemeralPalette");
    const unregister = registerZ0ActionEnv({
      setThemeMode: () => {},
      setWindowGlass: () => {},
      setBlurStrength: () => {},
      navigate: () => {},
    });
    let on = false;
    const h = harness({
      inbox: (cursor) =>
        on && cursor === 0
          ? {
              messages: [
                {
                  id: 10,
                  action: "z0_apply_palette",
                  params: {
                    name: "Solarized Dark",
                    ground: "#002b36",
                    ink: "#839496",
                    accent: "#b58900",
                  },
                  session_id: "s1",
                },
                {
                  id: 11,
                  action: "unknown_phone_action",
                  params: {},
                  session_id: "s1",
                },
              ],
              after: 11,
              has_more: false,
            }
          : { messages: [], after: cursor, has_more: false },
    });
    try {
      await h.voice.start();
      h.ready();
      on = true;
      await vi.advanceTimersByTimeAsync(1100);
      expect(ephemeralPaletteStore.get()?.name).toBe("Solarized Dark");
      const eventPosts = h.calls
        .filter((c) => c.path === "/v1/events")
        .flatMap((c) => (Array.isArray(c.body) ? c.body : [])) as Array<{
        type?: string;
        data?: { id?: number; success?: boolean };
      }>;
      const toolResults = eventPosts.filter((e) => e.type === "tool_result");
      expect(toolResults).toContainEqual(
        expect.objectContaining({ data: expect.objectContaining({ id: 10, success: true }) }),
      );
      expect(toolResults).toContainEqual(
        expect.objectContaining({ data: expect.objectContaining({ id: 11, success: false }) }),
      );
      await h.voice.stop();
    } finally {
      unregister();
      clearEphemeralPalette();
    }
  });
});

describe("ContinuousVoice mic_to_wire", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const micToWirePosts = (calls: Call[]) =>
    calls
      .filter((c) => c.path === "/v1/events")
      .flatMap((c) => (Array.isArray(c.body) ? c.body : []))
      .filter((e) => (e as { type?: string }).type === "mic_to_wire") as Array<{
      data: { mic_to_wire_ms: number };
    }>;

  it("posts one mic_to_wire observation when outbound packets advance after speech_stopped", async () => {
    let packets = 100;
    const h = harness({ outboundPackets: async () => packets });
    await h.voice.start();
    h.ready();
    h.say({ type: "input_audio_buffer.speech_started" });
    h.say({ type: "input_audio_buffer.speech_stopped" });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(40);
    expect(micToWirePosts(h.calls)).toHaveLength(0);
    packets = 101;
    await vi.advanceTimersByTimeAsync(40);
    const posts = micToWirePosts(h.calls);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.data.mic_to_wire_ms).toBeGreaterThan(0);
    await h.voice.stop();
  });

  it("cancels the pending probe on stop(): no observation and no pending timers", async () => {
    let packets = 100;
    const h = harness({ outboundPackets: async () => packets });
    await h.voice.start();
    h.ready();
    h.say({ type: "input_audio_buffer.speech_stopped" });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await h.voice.stop();
    expect(vi.getTimerCount()).toBe(0);
    packets = 150;
    await vi.advanceTimersByTimeAsync(1000);
    expect(micToWirePosts(h.calls)).toHaveLength(0);
  });
});
