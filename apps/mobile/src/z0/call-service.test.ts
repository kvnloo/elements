/* oxlint-disable t3code/no-mock-soup-in-tests -- unit test stubbing Expo/React Native native modules in Node Vitest. */
import { describe, expect, it, vi } from "vite-plus/test";

const {
  requestPermissionMock,
  setHighRefreshRateMock,
  requireNativeModuleMock,
  requestAudioPermMock,
  setAudioModeAsyncMock,
  activateKeepAwakeMock,
  deactivateKeepAwakeMock,
} = vi.hoisted(() => ({
  requestPermissionMock: vi.fn(),
  setHighRefreshRateMock: vi.fn(),
  requireNativeModuleMock: vi.fn(() => ({
    setHighRefreshRate: setHighRefreshRateMock,
  })),
  requestAudioPermMock: vi.fn(),
  setAudioModeAsyncMock: vi.fn().mockResolvedValue(undefined),
  activateKeepAwakeMock: vi.fn().mockResolvedValue(undefined),
  deactivateKeepAwakeMock: vi.fn().mockResolvedValue(undefined),
}));

const platformState = vi.hoisted(() => ({ OS: "android", Version: 35 }));

vi.mock("expo", () => ({
  requireNativeModule: requireNativeModuleMock,
}));

vi.mock("expo-audio", () => ({
  requestRecordingPermissionsAsync: requestAudioPermMock,
  setAudioModeAsync: setAudioModeAsyncMock,
}));

vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: activateKeepAwakeMock,
  deactivateKeepAwake: deactivateKeepAwakeMock,
}));

vi.mock("react-native", () => ({
  Platform: platformState,
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: "android.permission.RECORD_AUDIO" },
    RESULTS: { GRANTED: "granted", DENIED: "denied" },
    request: requestPermissionMock,
  },
}));

import {
  bindCallService,
  nativeCallService,
  requestCallPermissions,
  setVoiceHighRefreshRate,
  type CallServicePort,
} from "./call-service";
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

  it("swallows native stop errors and still resets running state for later calls", () => {
    const state = createStore<VoiceState>(idle);
    const events: string[] = [];
    let stopThrows = true;
    const port: CallServicePort = {
      start: (_t, text) => events.push(`start:${text}`),
      update: (_t, text) => events.push(`update:${text}`),
      stop: () => {
        events.push("stop");
        if (stopThrows) throw new Error("native stop failed");
      },
      onAction: () => () => {},
    };
    const unbind = bindCallService(port, state, { hangUp: vi.fn(), setMuted: vi.fn() });
    const sibling = vi.fn();
    state.subscribe(sibling);

    state.set({ ...idle, phase: "listening" });
    expect(() => state.set({ ...idle, phase: "idle" })).not.toThrow();
    expect(sibling).toHaveBeenCalledTimes(2);

    stopThrows = false;
    state.set({ ...idle, phase: "listening" });
    state.set({ ...idle, phase: "idle" });
    expect(events).toEqual(["start:Listening", "stop", "start:Listening", "stop"]);
    unbind();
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

  it("requests iOS microphone permission via expo-audio", async () => {
    platformState.OS = "ios";
    requestAudioPermMock.mockReset();
    requestAudioPermMock.mockResolvedValueOnce({ granted: true }).mockResolvedValueOnce({
      granted: false,
    });
    await expect(requestCallPermissions()).resolves.toBe(true);
    await expect(requestCallPermissions()).resolves.toBe(false);
    platformState.OS = "android";
  });
});

describe("ios nativeCallService audio session", () => {
  it("configures background call audio and keep-awake on iOS", async () => {
    platformState.OS = "ios";
    setAudioModeAsyncMock.mockClear();
    activateKeepAwakeMock.mockClear();
    deactivateKeepAwakeMock.mockClear();

    const service = nativeCallService();
    expect(service).not.toBeNull();
    service?.start("z0live call", "Listening", false);
    await vi.waitFor(() => {
      expect(setAudioModeAsyncMock).toHaveBeenCalledWith({
        allowsRecording: true,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: "doNotMix",
      });
      expect(activateKeepAwakeMock).toHaveBeenCalledWith("z0live-call");
    });

    service?.stop();
    await vi.waitFor(() => {
      expect(setAudioModeAsyncMock).toHaveBeenLastCalledWith({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldPlayInBackground: false,
        interruptionMode: "doNotMix",
      });
      expect(deactivateKeepAwakeMock).toHaveBeenCalledWith("z0live-call");
    });
    platformState.OS = "android";
  });
});

describe("setVoiceHighRefreshRate", () => {
  it("invokes the native Android 120Hz lock when available and returns null off Android", async () => {
    platformState.OS = "android";
    setHighRefreshRateMock.mockReset();
    setHighRefreshRateMock.mockResolvedValueOnce({
      enabled: true,
      requestedHz: 120,
      activeHz: 120,
      maxHz: 120,
      modeId: 1,
    });
    await expect(setVoiceHighRefreshRate(true)).resolves.toEqual({
      enabled: true,
      requestedHz: 120,
      activeHz: 120,
      maxHz: 120,
      modeId: 1,
    });
    expect(setHighRefreshRateMock).toHaveBeenCalledWith(true);

    platformState.OS = "ios";
    await expect(setVoiceHighRefreshRate(true)).resolves.toBeNull();
    platformState.OS = "android";

    requireNativeModuleMock.mockImplementationOnce(() => {
      throw new Error("missing native module");
    });
    await expect(setVoiceHighRefreshRate(false)).resolves.toBeNull();
  });
});
