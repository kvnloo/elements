import * as SecureStore from "expo-secure-store";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import type { VoiceState } from "./continuous-voice";
import { DEFAULT_ORB_STYLE, loadOrbStyle, saveOrbStyle } from "./orb-style";
import { voiceLanesFrame } from "./voice-lanes";
import { lanesHtml, lanesInjection, lanesMessage } from "./voice-lanes-host";
import { parseBrokerLaneStatus, type Z0LiveLanes } from "./z0live-lanes";

const voice: VoiceState = {
  phase: "thinking",
  muted: false,
  lines: [],
  routes: [
    { lane: "fast", ms: 250 },
    { lane: "unknown", ms: 400 },
  ],
};
const sample: Z0LiveLanes = {
  sessionId: "call-a",
  updated: 100,
  now: 100,
  lanes: [
    { id: "fast", name: "Fast", model: "gpt-mini", since: 99, status: "working" },
    { id: "small", name: "Small", since: 98, status: "error" },
  ],
};

describe("voiceLanesFrame", () => {
  it("only the local call's matching projection can add in-progress lanes", () => {
    expect(voiceLanesFrame(voice, "call-b", sample).board.lanes).toEqual({ fast: "answered" });
    expect(voiceLanesFrame(voice, "call-a", sample).board.lanes).toEqual({
      fast: "thinking",
      small: "failed",
    });
    expect(voiceLanesFrame({ ...voice, routes: [] }).board.lanes).toEqual({});
  });

  it("maps hearing to listening and carries no transcript to the visualizer", () => {
    const frame = voiceLanesFrame(
      { ...voice, phase: "hearing", lines: [{ role: "user", text: "private transcript" }] },
      "call-a",
      sample,
    );
    expect(frame.call).toBe("listening");
    expect(JSON.stringify(frame)).not.toContain("private transcript");
  });

  it("muted or errored calls render idle", () => {
    expect(voiceLanesFrame({ ...voice, muted: true }).call).toBe("idle");
    expect(voiceLanesFrame({ ...voice, phase: "error" }).call).toBe("idle");
  });
});

describe("parseBrokerLaneStatus", () => {
  it("maps broker lane states and handoffs while ignoring empty sessions", () => {
    expect(parseBrokerLaneStatus(null)).toBeNull();
    expect(parseBrokerLaneStatus({ session_id: null, lanes: [] })).toBeNull();
    const parsed = parseBrokerLaneStatus({
      session_id: "call-1",
      at: 200,
      active_at: 199,
      lanes: [
        { id: "fast", role: "Fast", resolved: "gpt-mini", state: "thinking" },
        { id: "deep", role: "Deep", state: "verified", entry: { text: "checked" } },
        { id: "bad", role: "Bad", state: "dead", error: "timeout" },
      ],
    });
    expect(parsed).toEqual({
      sessionId: "call-1",
      updated: 199,
      now: 200,
      lanes: [
        { id: "fast", name: "Fast", model: "gpt-mini", status: "working", since: 199 },
        {
          id: "deep",
          name: "Deep",
          status: "idle",
          since: 199,
          handoff: { summary: "verified", result: "checked", at: 199 },
        },
        { id: "bad", name: "Bad", status: "error", step: "timeout", since: 199 },
      ],
    });
  });
});

describe("lanes-kit host", () => {
  it("embeds config safely and persists normalized orb styles via SecureStore", async () => {
    expect(DEFAULT_ORB_STYLE).toEqual({ orb: "jarvis-orb", theme: "jarvis" });
    vi.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(
      JSON.stringify({ orb: "unknown", theme: "ice" }),
    );
    await expect(loadOrbStyle()).resolves.toEqual(DEFAULT_ORB_STYLE);

    vi.mocked(SecureStore.setItemAsync).mockResolvedValueOnce(undefined);
    await saveOrbStyle({ orb: "ice-orb", theme: "dash" });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      "t3code.z0live.orb.v1",
      JSON.stringify({ orb: "ice-orb", theme: "dash" }),
    );

    const html = lanesHtml("jarvis-orb", "jarvis", false);
    expect(html).toContain('"orb":"jarvis-orb"');
    expect(html).toContain('"theme":"jarvis"');
    const injected = lanesInjection(lanesMessage(voiceLanesFrame(voice, "call-a", sample)));
    expect(injected).toContain("window.dashVoiceLanesReceive?.(");
  });
});
