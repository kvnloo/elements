import { describe, expect, it, vi } from "vite-plus/test";

const { requestPermissionMock } = vi.hoisted(() => ({ requestPermissionMock: vi.fn() }));

vi.mock("react-native", () => ({
  Platform: { OS: "android", Version: 34 },
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: "android.permission.RECORD_AUDIO" },
    RESULTS: { GRANTED: "granted", DENIED: "denied" },
    request: requestPermissionMock,
  },
}));

import { bindCallService, requestCallPermissions, type CallServicePort } from "./call-service";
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

describe("requestCallPermissions", () => {
  it("returns false without prompting notifications when microphone access is denied", async () => {
    requestPermissionMock.mockReset();
    requestPermissionMock.mockResolvedValueOnce("denied");
    await expect(requestCallPermissions()).resolves.toBe(false);
    expect(requestPermissionMock).toHaveBeenCalledTimes(1);
    expect(requestPermissionMock).toHaveBeenCalledWith("android.permission.RECORD_AUDIO");
  });

  it("requests notification permission on Android 13+ only after microphone access is granted", async () => {
    requestPermissionMock.mockReset();
    requestPermissionMock.mockResolvedValueOnce("granted").mockResolvedValueOnce("granted");
    await expect(requestCallPermissions()).resolves.toBe(true);
    expect(requestPermissionMock.mock.calls).toEqual([
      ["android.permission.RECORD_AUDIO"],
      ["android.permission.POST_NOTIFICATIONS"],
    ]);
  });
});
