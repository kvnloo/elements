import { describe, expect, it } from "vite-plus/test";

import { ContinuousVoice, type VoiceIO, type VoicePeer } from "./continuous-voice";
import { buildT3CallContext, readThreadTargetParams } from "./thread-target";

const THREAD_ID = "919cb724-3d89-4089-a5c6-19a8fd283678";

describe("thread-target", () => {
  it("extracts validated threadId and optional environmentId", () => {
    expect(readThreadTargetParams({ threadId: THREAD_ID, environmentId: "env-local" })).toEqual({
      threadId: THREAD_ID,
      environmentId: "env-local",
    });
    expect(readThreadTargetParams({ threadId: `  ${THREAD_ID}  ` })).toEqual({
      threadId: THREAD_ID,
    });
    expect(
      readThreadTargetParams({ threadId: [THREAD_ID], environmentId: ["env-a", "env-b"] }),
    ).toEqual({
      threadId: THREAD_ID,
      environmentId: "env-a",
    });
  });

  it("ignores draft, empty, null, or malformed params without inventing a thread target", () => {
    for (const bad of [
      undefined,
      null,
      [],
      {},
      { threadId: "" },
      { threadId: "   " },
      { threadId: "../evil" },
      { threadId: "has spaces" },
      { environmentId: "env-only" },
      { threadId: THREAD_ID, draft: true },
      { threadId: "draft:new-thread-1", environmentId: "env-local" },
    ]) {
      expect(readThreadTargetParams(bad)).toBeUndefined();
      expect(buildT3CallContext(bad)).toBeUndefined();
    }
    expect(readThreadTargetParams({ threadId: THREAD_ID, environmentId: "bad env!" })).toEqual({
      threadId: THREAD_ID,
    });
  });

  it("wires t3_target into ContinuousVoice /v1/realtime/session mint context", async () => {
    const calls: { path: string; body?: unknown }[] = [];
    const peer: VoicePeer = {
      offer: async () => "v=0 offer",
      answer: async () => {},
      mute: () => {},
      send: () => {},
      close: () => {},
    };
    const io: VoiceIO = {
      request: async (path, body) => {
        calls.push({ path, body });
        if (path === "/v1/realtime/session")
          return { session_id: "s-t3", value: "secret", transport: "realtime" };
        if (path === "provider:answer") return "v=0 answer";
        if (path.startsWith("/v1/inbox")) return { messages: [], after: 0, has_more: false };
        return {};
      },
      peer: async (_event, ready) => {
        ready();
        return peer;
      },
      changed: () => {},
    };

    const callContext = buildT3CallContext({ threadId: THREAD_ID, environmentId: "env-local" });
    expect(callContext).toEqual({
      t3_target: { thread_id: THREAD_ID, environment_id: "env-local" },
    });

    const voice = new ContinuousVoice(io);
    await voice.start(callContext);
    await voice.stop("done");

    const mint = calls.find((call) => call.path === "/v1/realtime/session");
    expect(mint?.body).toMatchObject({
      client: "t3code",
      context: {
        app: "com.t3tools.t3code",
        t3_target: { thread_id: THREAD_ID, environment_id: "env-local" },
      },
    });
  });
});
