import { describe, expect, it } from "vite-plus/test";

import type { VoiceState } from "./continuous-voice";
import { voiceLanesFrame } from "./voice-lanes";
import type { Z0LiveLanes } from "./z0live-lanes";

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
