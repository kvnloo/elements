import { PermissionsAndroid, Platform } from "react-native";

import type { VoicePeer } from "./continuous-voice";
import { outboundAudioPackets } from "./mic-to-wire";

/** Native WebRTC media. react-native-webrtc is required lazily so a flag-off build never loads it. */
export async function createVoicePeer(
  event: (raw: string) => void,
  ready: () => void,
  lost: () => void,
): Promise<VoicePeer> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    throw new Error("z0live calls require iOS or Android.");
  }
  if (Platform.OS === "android") {
    const permission = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    );
    if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error("Microphone permission denied.");
    }
  } else {
    const { requestRecordingPermissionsAsync } = await import("expo-audio");
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) {
      throw new Error("Microphone permission denied.");
    }
  }
  const { RTCPeerConnection, mediaDevices } = await import("react-native-webrtc");
  const peer = new RTCPeerConnection({ iceServers: [] });
  let closed = false;
  let notified = false;
  let lostReported = false;
  let disconnectTimer: ReturnType<typeof setTimeout> | undefined;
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
  const stream = await mediaDevices
    .getUserMedia({ audio: true, video: false })
    .catch((error: unknown) => {
      peer.close();
      throw error;
    });
  // Muted until ICE AND the data channel are ready; native remote audio renders automatically.
  for (const track of stream.getAudioTracks()) {
    track.enabled = false;
    peer.addTrack(track, stream);
  }
  const channel = peer.createDataChannel("oai-events");
  const check = () => {
    if (closed) return;
    if (peer.connectionState === "disconnected") {
      // ICE can briefly flap between networks; a recovered peer keeps its call and microphone.
      if (!disconnectTimer) {
        disconnectTimer = setTimeout(() => {
          disconnectTimer = undefined;
          if (!closed && peer.connectionState === "disconnected") notifyLost();
        }, 5_000);
      }
      return;
    }
    clearDisconnect();
    if (peer.connectionState === "failed" || peer.connectionState === "closed") {
      notifyLost();
      return;
    }
    if (!notified && peer.connectionState === "connected" && channel.readyState === "open") {
      notified = true;
      ready();
    }
  };
  peer.addEventListener("connectionstatechange", check);
  channel.addEventListener("open", check);
  channel.addEventListener("close", notifyLost);
  channel.addEventListener("message", (message) => {
    if (!closed && typeof message.data === "string" && message.data.length <= 131072)
      event(message.data);
  });
  channel.addEventListener("error", notifyLost);
  return {
    async offer() {
      const description: unknown = await peer.createOffer({ offerToReceiveAudio: true });
      if (
        typeof description !== "object" ||
        description === null ||
        !("sdp" in description) ||
        typeof description.sdp !== "string"
      ) {
        throw new Error("No SDP offer");
      }
      await peer.setLocalDescription({ type: "offer", sdp: description.sdp });
      // Provider signaling accepts the initial SDP; ICE candidates gather during the HTTP exchange.
      return peer.localDescription?.sdp ?? description.sdp;
    },
    async answer(sdp) {
      if (!closed) await peer.setRemoteDescription({ type: "answer", sdp });
    },
    async outboundPackets() {
      if (closed || typeof peer.getStats !== "function") return undefined;
      return outboundAudioPackets(await peer.getStats());
    },
    mute(value) {
      for (const track of stream.getAudioTracks()) track.enabled = !value && !closed;
    },
    send(value) {
      if (closed) return;
      if (channel.readyState !== "open" || channel.bufferedAmount >= 262144) {
        notifyLost();
        return;
      }
      channel.send(JSON.stringify(value));
    },
    close() {
      if (closed) return;
      closed = true;
      clearDisconnect();
      for (const track of stream.getTracks()) {
        track.enabled = false;
        track.stop();
      }
      channel.close();
      peer.close();
      stream.release();
    },
  };
}
