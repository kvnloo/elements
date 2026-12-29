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
    request?: (path: string, body?: unknown) => Promise<unknown> | undefined;
    captureReleased?: () => void;
    acquireStopTimeoutMs?: number;
    peerFactory?: (defaultPeer: VoicePeer, signal?: AbortSignal) => Promise<VoicePeer>;
    muteThrows?: boolean | ((value: boolean) => boolean);
    changedThrows?: () => boolean;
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
    mute: (value) => {
      const shouldThrow =
        typeof overrides.muteThrows === "function"
          ? overrides.muteThrows(value)
          : overrides.muteThrows === true;
      if (shouldThrow) throw new Error("native mute failed");
    },
    send: (event) => void sent.push(event as Record<string, unknown>),
    close: () => {
      closed = true;
    },
    ...(overrides.outboundPackets ? { outboundPackets: overrides.outboundPackets } : {}),
  };
  const io: VoiceIO = {
    request: async (path, body) => {
      calls.push({ path, body });
      const overridden = overrides.request?.(path, body);
      if (overridden !== undefined) return overridden;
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
    peer: async (event, onReady, onLost, signal) => {
      emit = event;
      ready = onReady;
      lost = onLost;
      return overrides.peerFactory ? overrides.peerFactory(peer, signal) : peer;
    },
    changed: (state) => {
      states.push(state);
      if (overrides.changedThrows?.()) throw new Error("subscriber failed");
    },
    ...(overrides.captureReleased ? { captureReleased: overrides.captureReleased } : {}),
    ...(overrides.acquireStopTimeoutMs !== undefined
      ? { acquireStopTimeoutMs: overrides.acquireStopTimeoutMs }
      : {}),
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
    const { drivingMode } = await import("./actions/drivingMode");
    drivingMode.set(false);
    const unregister = registerZ0ActionEnv({
      setThemeMode: () => {},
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
                  action: "z0_set_driving_mode",
                  params: { on: true },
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
      expect(drivingMode.get()).toBe(true);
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
      drivingMode.set(false);
    }
  });

  it("waitForRemote: false releases local capture immediately while remote teardown completes independently", async () => {
    let releaseCancel!: () => void;
    const cancelGate = new Promise<unknown>((resolve) => {
      releaseCancel = () => resolve({ ok: true });
    });
    const captureReleased = vi.fn();
    const h = harness({
      captureReleased,
      request: (path) => (path === "/v1/tools/cancel_work" ? cancelGate : undefined),
    });

    await h.voice.start();
    h.ready();

    await h.voice.stop(undefined, { waitForRemote: false });
    expect(h.isClosed()).toBe(true);
    expect(captureReleased).toHaveBeenCalledTimes(1);
    expect(h.voice.state.phase).toBe("idle");
    expect(h.calls.some((call) => call.path === "/v1/tools/cancel_work")).toBe(true);
    expect(h.calls.some((call) => call.path === "/v1/sessions/s1/end")).toBe(false);

    releaseCancel();
    await flush();
    expect(h.calls.some((call) => call.path === "/v1/sessions/s1/end")).toBe(true);
  });

  it("bounds stop() during an unresolved peer acquisition, unblocks start(), and disposes the late peer once", async () => {
    let resolveLatePeer!: (p: VoicePeer) => void;
    let firstAcquire = true;
    const lateMute = vi.fn();
    const lateClose = vi.fn();
    const latePeer: VoicePeer = {
      offer: async () => "v=0 offer",
      answer: async () => {},
      mute: lateMute,
      send: () => {},
      close: lateClose,
    };
    const captureReleased = vi.fn();
    const h = harness({
      acquireStopTimeoutMs: 50,
      captureReleased,
      peerFactory: (defaultPeer) => {
        if (firstAcquire) {
          firstAcquire = false;
          return new Promise<VoicePeer>((resolve) => {
            resolveLatePeer = resolve;
          });
        }
        return Promise.resolve(defaultPeer);
      },
    });

    const startP = h.voice.start();
    await flush();

    let stopDone = false;
    const stopP = h.voice.stop(undefined, { waitForRemote: false }).then(() => {
      stopDone = true;
    });
    await vi.advanceTimersByTimeAsync(60);
    await stopP;
    await startP;

    expect(stopDone).toBe(true);
    expect(captureReleased).toHaveBeenCalledTimes(1);
    expect(h.voice.state.phase).toBe("idle");

    // Late peer resolution after stop() must still be muted & closed cleanly (exactly once).
    resolveLatePeer(latePeer);
    await flush();
    expect(lateMute).toHaveBeenCalledTimes(1);
    expect(lateMute).toHaveBeenCalledWith(true);
    expect(lateClose).toHaveBeenCalledTimes(1);

    // Subsequent call starts cleanly without being blocked by the earlier hung acquisition.
    await h.voice.start();
    h.ready();
    expect(h.voice.state.phase).toBe("listening");
    await h.voice.stop();
  });

  it("fails closed and stops the call when live mute(true) throws instead of falsely reporting muted", async () => {
    const captureReleased = vi.fn();
    let failMute = false;
    const h = harness({
      captureReleased,
      muteThrows: (val) => failMute && val,
    });

    await h.voice.start();
    h.ready();
    expect(h.voice.state.phase).toBe("listening");
    expect(h.voice.state.muted).toBe(false);

    failMute = true;
    expect(() => h.voice.mute(true)).not.toThrow();
    await flush();

    // Never publishes muted: true when native mute could not be confirmed; immediately closes peer.
    expect(h.states.some((st) => st.muted)).toBe(false);
    expect(h.isClosed()).toBe(true);
    expect(h.voice.state.phase).toBe("error");
    expect(h.voice.state.note).toMatch(/mute failed/i);
    expect(captureReleased).toHaveBeenCalledTimes(1);
  });

  it("fails closed on ready() if pre-connect muted state cannot be enforced natively", async () => {
    const captureReleased = vi.fn();
    let failOnReadyMute = false;
    const h = harness({
      captureReleased,
      muteThrows: (val) => failOnReadyMute && val,
    });

    await h.voice.start();
    // User toggles mute while connecting (peer is already muted on acquisition).
    h.voice.mute(true);
    expect(h.voice.state.muted).toBe(true);
    failOnReadyMute = true;
    h.ready();
    await flush();

    expect(h.isClosed()).toBe(true);
    expect(h.voice.state.phase).toBe("error");
    expect(h.voice.state.muted).toBe(false);
    expect(captureReleased).toHaveBeenCalledTimes(1);
  });

  it("completes peer close and capture release even when native mute() and subscriber throw during teardown", async () => {
    const captureReleased = vi.fn();
    let throwOnMute = false;
    let throwOnChanged = false;
    const h = harness({
      captureReleased,
      muteThrows: () => throwOnMute,
      changedThrows: () => throwOnChanged,
    });

    await h.voice.start();
    h.ready();

    // Teardown must still close the peer and notify captureReleased even if mute and changed throw.
    throwOnMute = true;
    throwOnChanged = true;
    await expect(h.voice.stop(undefined, { waitForRemote: false })).resolves.toBeUndefined();
    expect(h.isClosed()).toBe(true);
    expect(captureReleased).toHaveBeenCalledTimes(1);
  });

  it("aborts the AbortSignal passed to io.peer() immediately when stop() runs during acquisition", async () => {
    let observedSignal: AbortSignal | undefined;
    const h = harness({
      peerFactory: (_defaultPeer, signal) => {
        observedSignal = signal;
        return new Promise<VoicePeer>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
      },
    });

    const startP = h.voice.start();
    await flush();
    expect(observedSignal).toBeDefined();
    expect(observedSignal?.aborted).toBe(false);

    await h.voice.stop(undefined, { waitForRemote: false });
    await startP;
    expect(observedSignal?.aborted).toBe(true);
  });
});
