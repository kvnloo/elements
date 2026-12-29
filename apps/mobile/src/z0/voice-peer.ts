import { PermissionsAndroid, Platform } from "react-native";

import type { VoicePeer } from "./continuous-voice";
import { outboundAudioPackets } from "./mic-to-wire";

function createAbortError(): Error {
  return Object.assign(new Error("Voice call cancelled."), { name: "AbortError" });
}

interface MediaTrackLike {
  enabled: boolean;
  stop(): void;
}

interface MediaStreamLike {
  getTracks(): Array<MediaTrackLike>;
  release(): void;
}

function disposeStream(stream: MediaStreamLike): void {
  let tracks: Array<MediaTrackLike> = [];
  try {
    tracks = stream.getTracks();
  } catch {
    /* Best-effort track enumeration during teardown. */
  }
  for (const track of tracks) {
    try {
      track.enabled = false;
    } catch {
      /* Best-effort track mute during teardown. */
    }
    try {
      track.stop();
    } catch {
      /* Best-effort track teardown. */
    }
  }
  try {
    stream.release();
  } catch {
    /* Ignore release errors during cleanup. */
  }
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
  onLateResolve?: (value: T) => void,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    void promise.then(
      (value) => {
        try {
          onLateResolve?.(value);
        } catch {
          /* Best-effort late-resource disposal. */
        }
      },
      () => undefined,
    );
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (settled || signal.aborted) {
          try {
            onLateResolve?.(value);
          } catch {
            /* Best-effort late-resource disposal. */
          }
          if (!settled) {
            settled = true;
            reject(createAbortError());
          }
          return;
        }
        settled = true;
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        reject(error);
      },
    );
  });
}

/** Native WebRTC media. react-native-webrtc is required lazily so a flag-off build never loads it. */
export async function createVoicePeer(
  event: (raw: string) => void,
  ready: () => void,
  lost: () => void,
  signal?: AbortSignal,
): Promise<VoicePeer> {
  if (signal?.aborted) throw createAbortError();
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    throw new Error("z0live calls require iOS or Android.");
  }
  if (Platform.OS === "android") {
    const permission = await raceWithAbort(
      PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO),
      signal,
    );
    if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error("Microphone permission denied.");
    }
  } else {
    const { requestRecordingPermissionsAsync } = await raceWithAbort(import("expo-audio"), signal);
    const permission = await raceWithAbort(requestRecordingPermissionsAsync(), signal);
    if (!permission.granted) {
      throw new Error("Microphone permission denied.");
    }
  }
  const { RTCPeerConnection, mediaDevices } = await raceWithAbort(
    import("react-native-webrtc"),
    signal,
  );
  if (signal?.aborted) throw createAbortError();
  // Acquire media before allocating the native peer so an unresolved or cancelled acquisition never strands a peer.
  const stream = await raceWithAbort(
    mediaDevices.getUserMedia({ audio: true, video: false }),
    signal,
    disposeStream,
  );
  if (signal?.aborted) {
    disposeStream(stream);
    throw createAbortError();
  }
  let closed = false;
  let notified = false;
  let lostReported = false;
  let disconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let peer: InstanceType<typeof RTCPeerConnection> | undefined;
  let channel: ReturnType<InstanceType<typeof RTCPeerConnection>["createDataChannel"]> | undefined;
  const clearDisconnect = (): void => {
    clearTimeout(disconnectTimer);
    disconnectTimer = undefined;
  };
  const notifyLost = (): void => {
    if (closed || lostReported) return;
    lostReported = true;
    clearDisconnect();
    lost();
  };
  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    clearDisconnect();
    disposeStream(stream);
    try {
      channel?.close();
    } catch {
      /* Ignore close errors during cleanup. */
    }
    try {
      peer?.close();
    } catch {
      /* Ignore close errors during cleanup. */
    }
  };
  let activePeer: InstanceType<typeof RTCPeerConnection>;
  let activeChannel: ReturnType<InstanceType<typeof RTCPeerConnection>["createDataChannel"]>;
  try {
    activePeer = new RTCPeerConnection({ iceServers: [] });
    peer = activePeer;
    // Muted until ICE AND the data channel are ready; native remote audio renders automatically.
    for (const track of stream.getAudioTracks()) {
      track.enabled = false;
      activePeer.addTrack(track, stream);
    }
    activeChannel = activePeer.createDataChannel("oai-events");
    channel = activeChannel;
    const check = () => {
      if (closed) return;
      if (activePeer.connectionState === "disconnected") {
        // ICE can briefly flap between networks; a recovered peer keeps its call and microphone.
        if (!disconnectTimer) {
          disconnectTimer = setTimeout(() => {
            disconnectTimer = undefined;
            if (!closed && activePeer.connectionState === "disconnected") notifyLost();
          }, 5_000);
        }
        return;
      }
      clearDisconnect();
      if (activePeer.connectionState === "failed" || activePeer.connectionState === "closed") {
        notifyLost();
        return;
      }
      if (
        !notified &&
        activePeer.connectionState === "connected" &&
        activeChannel.readyState === "open"
      ) {
        notified = true;
        ready();
      }
    };
    activePeer.addEventListener("connectionstatechange", check);
    activeChannel.addEventListener("open", check);
    activeChannel.addEventListener("close", notifyLost);
    activeChannel.addEventListener("message", (message) => {
      if (!closed && typeof message.data === "string" && message.data.length <= 131072)
        event(message.data);
    });
    activeChannel.addEventListener("error", notifyLost);
    if (signal?.aborted) {
      throw createAbortError();
    }
  } catch (error) {
    cleanup();
    throw error;
  }
  return {
    async offer() {
      const description: unknown = await activePeer.createOffer({ offerToReceiveAudio: true });
      if (
        typeof description !== "object" ||
        description === null ||
        !("sdp" in description) ||
        typeof description.sdp !== "string"
      ) {
        throw new Error("No SDP offer");
      }
      await activePeer.setLocalDescription({ type: "offer", sdp: description.sdp });
      // Provider signaling accepts the initial SDP; ICE candidates gather during the HTTP exchange.
      return activePeer.localDescription?.sdp ?? description.sdp;
    },
    async answer(sdp) {
      if (!closed) await activePeer.setRemoteDescription({ type: "answer", sdp });
    },
    async outboundPackets() {
      if (closed || typeof activePeer.getStats !== "function") return undefined;
      return outboundAudioPackets(await activePeer.getStats());
    },
    mute(value) {
      if (closed) return;
      const tracks = stream.getAudioTracks();
      const failures: string[] = [];
      for (const track of tracks) {
        try {
          track.enabled = !value && !closed;
        } catch (error) {
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }
      if (failures.length > 0) {
        throw new Error(
          `Failed to ${value ? "mute" : "unmute"} ${failures.length} audio track(s): ${failures.join("; ")}`,
        );
      }
    },
    send(value) {
      if (closed) return;
      if (activeChannel.readyState !== "open" || activeChannel.bufferedAmount >= 262144) {
        notifyLost();
        return;
      }
      activeChannel.send(JSON.stringify(value));
    },
    close() {
      cleanup();
    },
  };
}
