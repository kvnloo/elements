import { PermissionsAndroid, Platform } from "react-native";

import type { VoiceState } from "./continuous-voice";
import type { Store } from "./store";

/** Keeps the call active across backgrounding: Android foreground service or iOS audio session. */
export interface CallServicePort {
  start(title: string, text: string, muted: boolean): void;
  update(title: string, text: string, muted: boolean): void;
  stop(): void;
  onAction(listener: (action: string) => void): () => void;
}

export interface DisplayRefreshRateState {
  readonly enabled: boolean;
  readonly requestedHz: number;
  readonly activeHz: number;
  readonly maxHz: number;
  readonly modeId: number;
}

const TITLE = "z0live call";
const TEXT: Record<VoiceState["phase"], string> = {
  idle: "",
  error: "",
  connecting: "Connecting",
  listening: "Listening",
  hearing: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
};

function iosCallAudioSessionService(): CallServicePort {
  const configureSession = (active: boolean) => {
    void import("expo-audio")
      .then(({ setAudioModeAsync }) =>
        setAudioModeAsync({
          allowsRecording: active,
          playsInSilentMode: true,
          shouldPlayInBackground: active,
          interruptionMode: "doNotMix",
        }),
      )
      .catch(() => undefined);
    void import("expo-keep-awake")
      .then(({ activateKeepAwakeAsync, deactivateKeepAwake }) =>
        active ? activateKeepAwakeAsync("z0live-call") : deactivateKeepAwake("z0live-call"),
      )
      .catch(() => undefined);
  };
  return {
    start: () => configureSession(true),
    update: () => {},
    stop: () => configureSession(false),
    onAction: () => () => {},
  };
}

/** Keeps the call alive across backgrounding via Android Z0CallService or iOS audio session. */
export function nativeCallService(): CallServicePort | null {
  if (Platform.OS === "ios") return iosCallAudioSessionService();
  if (Platform.OS !== "android") return null;
  try {
    const { requireNativeModule } = require("expo") as typeof import("expo");
    const native = requireNativeModule<{
      start(title: string, text: string, muted: boolean): void;
      update(title: string, text: string, muted: boolean): void;
      stop(): void;
      addListener(
        event: "onAction",
        listener: (e: { action: string }) => void,
      ): {
        remove(): void;
      };
    }>("Z0CallService");
    return {
      start: (title, text, muted) => native.start(title, text, muted),
      update: (title, text, muted) => native.update(title, text, muted),
      stop: () => native.stop(),
      onAction: (listener) => {
        const sub = native.addListener("onAction", (e) => listener(e.action));
        return () => sub.remove();
      },
    };
  } catch {
    return null;
  }
}

const isLive = (state: VoiceState): boolean => state.phase !== "idle" && state.phase !== "error";

/**
 * Mirrors the call onto the service: running exactly while the call is live, notification text
 * and mute label following the call state, and the notification's Hang up / Mute driving the call.
 * The service only keeps the process and microphone alive; it never ends a call on its own.
 */
export function bindCallService(
  port: CallServicePort,
  state: Pick<Store<VoiceState>, "get" | "subscribe">,
  controls: { hangUp(): void; setMuted(muted: boolean): void },
): () => void {
  let running = false;
  let shown = "";
  const sync = (): void => {
    const next = state.get();
    if (!isLive(next)) {
      const wasRunning = running;
      running = false;
      shown = "";
      if (wasRunning) {
        try {
          port.stop();
        } catch {
          // Native foreground-service teardown must never abort call-state subscribers.
        }
      }
      return;
    }
    const text = next.muted ? "Muted" : TEXT[next.phase];
    const key = `${text}|${next.muted}`;
    if (!running) {
      try {
        port.start(TITLE, text, next.muted);
        running = true;
        shown = key;
      } catch {
        running = false;
        shown = "";
      }
    } else if (key !== shown) {
      try {
        port.update(TITLE, text, next.muted);
        shown = key;
      } catch {
        // Ignore transient notification update failures while keeping the call live.
      }
    }
  };
  const stopListening = port.onAction((action) => {
    if (action === "hangup") controls.hangUp();
    else if (action === "mute") controls.setMuted(true);
    else if (action === "unmute") controls.setMuted(false);
  });
  const unsubscribe = state.subscribe(sync);
  sync();
  return () => {
    unsubscribe();
    stopListening();
    const wasRunning = running;
    running = false;
    shown = "";
    if (wasRunning) {
      try {
        port.stop();
      } catch {
        // Ignore native foreground-service teardown errors on unbind.
      }
    }
  };
}

/**
 * Locks Android's Activity display mode and Android 15+ frame-rate vote to the highest supported
 * refresh rate (120 Hz on Samsung S25) while voice animations run on screen, and restores it
 * when disabled or backgrounded. Returns null off Android or in builds without the module.
 */
export async function setVoiceHighRefreshRate(
  enabled: boolean,
): Promise<DisplayRefreshRateState | null> {
  if (Platform.OS !== "android") return null;
  try {
    const { requireNativeModule } = await import("expo");
    const native = requireNativeModule<{
      setHighRefreshRate?: (enabled: boolean) => Promise<DisplayRefreshRateState>;
    }>("Z0CallService");
    if (typeof native.setHighRefreshRate !== "function") return null;
    return await native.setHighRefreshRate(enabled);
  } catch {
    return null;
  }
}

/**
 * Requests runtime microphone permission on iOS (`expo-audio`) and Android (`RECORD_AUDIO`),
 * plus Android 13+ notification permission so Hang up / Mute controls stay visible.
 */
export async function requestCallPermissions(): Promise<boolean> {
  if (Platform.OS === "ios") {
    try {
      const { requestRecordingPermissionsAsync } = await import("expo-audio");
      const permission = await requestRecordingPermissionsAsync();
      return Boolean(permission.granted);
    } catch {
      return false;
    }
  }
  if (Platform.OS !== "android") return true;
  const audio = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).catch(
    () => PermissionsAndroid.RESULTS.DENIED,
  );
  if (audio !== PermissionsAndroid.RESULTS.GRANTED) return false;
  if (Number(Platform.Version) >= 33) {
    await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS" as never).catch(
      () => undefined,
    );
  }
  return true;
}
