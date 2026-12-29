/* oxlint-disable t3code/no-mock-soup-in-tests -- unit test stubbing Expo/React Native native modules in Node Vitest. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const {
  requestPermissionMock,
  requestAudioPermMock,
  mockTrack,
  mockStream,
  mockChannel,
  mockPeer,
  getUserMediaMock,
} = vi.hoisted(() => {
  const mockTrack = { enabled: true, stop: vi.fn() };
  const mockStream = {
    getAudioTracks: () => [mockTrack],
    getTracks: () => [mockTrack],
    release: vi.fn(),
  };
  const mockChannel = {
    readyState: "open",
    bufferedAmount: 0,
    addEventListener: vi.fn(),
    send: vi.fn(),
    close: vi.fn(),
  };
  const mockPeer = {
    connectionState: "connected",
    localDescription: { sdp: "v=0\r\n" },
    addTrack: vi.fn(),
    createDataChannel: vi.fn(() => mockChannel),
    addEventListener: vi.fn(),
    createOffer: vi.fn(async () => ({ sdp: "v=0\r\noffer" })),
    setLocalDescription: vi.fn(async () => undefined),
    setRemoteDescription: vi.fn(async () => undefined),
    close: vi.fn(),
  };
  return {
    requestPermissionMock: vi.fn(),
    requestAudioPermMock: vi.fn(),
    mockTrack,
    mockStream,
    mockChannel,
    mockPeer,
    getUserMediaMock: vi.fn(async () => mockStream),
  };
});

const platformState = vi.hoisted(() => ({ OS: "ios" }));

vi.mock("react-native", () => ({
  Platform: platformState,
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: "android.permission.RECORD_AUDIO" },
    RESULTS: { GRANTED: "granted", DENIED: "denied" },
    request: requestPermissionMock,
  },
}));

vi.mock("expo-audio", () => ({
  requestRecordingPermissionsAsync: requestAudioPermMock,
}));

vi.mock("react-native-webrtc", () => ({
  RTCPeerConnection: function MockRTCPeerConnection() {
    return mockPeer;
  },
  mediaDevices: {
    getUserMedia: getUserMediaMock,
  },
}));

import { createVoicePeer } from "./voice-peer";

describe("createVoicePeer cross-platform", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTrack.enabled = true;
    mockPeer.connectionState = "connected";
    mockChannel.readyState = "open";
  });

  afterEach(() => {
    platformState.OS = "ios";
  });

  it("supports iOS microphone permission and WebRTC session lifecycle", async () => {
    platformState.OS = "ios";
    requestAudioPermMock.mockResolvedValueOnce({ granted: true });

    const peer = await createVoicePeer(vi.fn(), vi.fn(), vi.fn());
    expect(requestAudioPermMock).toHaveBeenCalledTimes(1);
    expect(requestPermissionMock).not.toHaveBeenCalled();

    const sdp = await peer.offer();
    expect(sdp).toContain("v=0");
    await peer.answer("v=0\r\nanswer");
    peer.mute(false);
    expect(mockTrack.enabled).toBe(true);
    peer.mute(true);
    expect(mockTrack.enabled).toBe(false);
    peer.send({ type: "ping" });
    expect(mockChannel.send).toHaveBeenCalledWith('{"type":"ping"}');
    peer.close();
    expect(mockPeer.close).toHaveBeenCalledTimes(1);
    expect(mockStream.release).toHaveBeenCalledTimes(1);
  });

  it("rejects iOS call when microphone permission is denied", async () => {
    platformState.OS = "ios";
    requestAudioPermMock.mockResolvedValueOnce({ granted: false });
    await expect(createVoicePeer(vi.fn(), vi.fn(), vi.fn())).rejects.toThrow(
      "Microphone permission denied.",
    );
  });

  it("supports Android RECORD_AUDIO permission and rejects unsupported web platform", async () => {
    platformState.OS = "android";
    requestPermissionMock.mockResolvedValueOnce("granted");
    const peer = await createVoicePeer(vi.fn(), vi.fn(), vi.fn());
    expect(requestPermissionMock).toHaveBeenCalledWith("android.permission.RECORD_AUDIO");
    peer.close();

    platformState.OS = "web";
    await expect(createVoicePeer(vi.fn(), vi.fn(), vi.fn())).rejects.toThrow(
      "z0live calls require iOS or Android.",
    );
  });

  it("stops tracks, releases the stream, and closes the peer when post-acquisition setup throws", async () => {
    platformState.OS = "ios";
    requestAudioPermMock.mockResolvedValueOnce({ granted: true });
    mockPeer.addTrack.mockImplementationOnce(() => {
      throw new Error("addTrack failed");
    });

    await expect(createVoicePeer(vi.fn(), vi.fn(), vi.fn())).rejects.toThrow("addTrack failed");
    expect(mockTrack.stop).toHaveBeenCalledTimes(1);
    expect(mockStream.release).toHaveBeenCalledTimes(1);
    expect(mockPeer.close).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    requestAudioPermMock.mockResolvedValueOnce({ granted: true });
    mockPeer.createDataChannel.mockImplementationOnce(() => {
      throw new Error("createDataChannel failed");
    });

    await expect(createVoicePeer(vi.fn(), vi.fn(), vi.fn())).rejects.toThrow(
      "createDataChannel failed",
    );
    expect(mockTrack.stop).toHaveBeenCalledTimes(1);
    expect(mockStream.release).toHaveBeenCalledTimes(1);
    expect(mockPeer.close).toHaveBeenCalledTimes(1);
  });

  it("still stops tracks, closes channel/peer, and releases stream when track.enabled setter throws", async () => {
    let throwOnEnabled = false;
    const throwingTrack = {
      stop: vi.fn(),
      get enabled() {
        return true;
      },
      set enabled(_v: boolean) {
        if (throwOnEnabled) throw new Error("native track.enabled failed");
      },
    };
    const throwingStream = {
      getAudioTracks: () => [throwingTrack],
      getTracks: () => [throwingTrack],
      release: vi.fn(),
    };
    platformState.OS = "ios";
    requestAudioPermMock.mockResolvedValueOnce({ granted: true });
    getUserMediaMock.mockResolvedValueOnce(throwingStream as never);

    const peer = await createVoicePeer(vi.fn(), vi.fn(), vi.fn());
    throwOnEnabled = true;
    expect(() => peer.mute(true)).not.toThrow();
    expect(() => peer.close()).not.toThrow();
    expect(throwingTrack.stop).toHaveBeenCalledTimes(1);
    expect(mockChannel.close).toHaveBeenCalledTimes(1);
    expect(mockPeer.close).toHaveBeenCalledTimes(1);
    expect(throwingStream.release).toHaveBeenCalledTimes(1);
  });
});
