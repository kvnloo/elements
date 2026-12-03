import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: 34 },
  PermissionsAndroid: {},
}));

import { bindCallService, type CallServicePort } from "./call-service";
import type { VoiceState } from "./continuous-voice";
import { createStore } from "./store";

const idle: VoiceState = { phase: "idle", muted: false, lines: [] };

function setup() {
  const state = createStore<VoiceState>(idle);
  const calls: string[] = [];
  let action: (a: string) => void = () => {};
  const port: CallServicePort = {
    start: (_t, text, muted) => calls.push(`start:${text}:${muted}`),
    update: (_t, text, muted) => calls.push(`update:${text}:${muted}`),
    stop: () => calls.push("stop"),
    onAction: (l) => ((action = l), () => calls.push("unlisten")),
  };
  const controls = { hangUp: vi.fn(), setMuted: vi.fn() };
  const unbind = bindCallService(port, state, controls);
  return { state, calls, controls, unbind, fire: (a: string) => action(a) };
}

describe("bindCallService", () => {
  it("runs the service exactly while the call is live", () => {
    const { state, calls } = setup();
    expect(calls).toEqual([]);
    state.set({ ...idle, phase: "connecting" });
    state.set({ ...idle, phase: "listening" });
    state.set({ ...idle, phase: "hearing" });
    state.set({ ...idle, phase: "idle" });
    expect(calls).toEqual(["start:Connecting:false", "update:Listening:false", "stop"]);
  });

  it("stops when the call errors and does not stop twice", () => {
    const { state, calls } = setup();
    state.set({ ...idle, phase: "listening" });
    state.set({ ...idle, phase: "error" });
    state.set({ ...idle, phase: "idle" });
    expect(calls).toEqual(["start:Listening:false", "stop"]);
  });

  it("shows Muted and the mute state in the notification", () => {
    const { state, calls } = setup();
    state.set({ ...idle, phase: "listening" });
    state.set({ ...idle, phase: "listening", muted: true });
    expect(calls).toEqual(["start:Listening:false", "update:Muted:true"]);
  });

  it("maps notification actions to call controls", () => {
    const { controls, fire } = setup();
    fire("hangup");
    fire("mute");
    fire("unmute");
    expect(controls.hangUp).toHaveBeenCalledTimes(1);
    expect(controls.setMuted.mock.calls).toEqual([[true], [false]]);
  });

  it("stops a live service when unbound", () => {
    const { state, calls, unbind } = setup();
    state.set({ ...idle, phase: "speaking" });
    unbind();
    expect(calls).toEqual(["start:Speaking:false", "unlisten", "stop"]);
  });
});
