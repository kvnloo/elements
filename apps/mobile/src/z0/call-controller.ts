import { drivingMode } from "./actions/drivingMode";
import { createBrokerIO } from "./broker-io";
import { bindCallService, nativeCallService, requestCallPermissions } from "./call-service";
import { ContinuousVoice, type VoiceState } from "./continuous-voice";
import type { Z0Pairing } from "./pairing";
import { createStore } from "./store";
import { voicePhase } from "./voice-phase";

export interface CallCaption {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly final: boolean;
}

const IDLE: VoiceState = { phase: "idle", muted: false, lines: [] };

/** App-wide call state. One call at a time; the screen reads it, the controller below writes it. */
export const callState = createStore<VoiceState>(IDLE);
export const callCaption = createStore<CallCaption | null>(null);

let active: ContinuousVoice | null = null;
let startingGeneration: number | null = null;
let callGeneration = 0;
let releaseCapture: Promise<void> = Promise.resolve();
let serviceBound = false;

/** Keeps the call alive in the background (Android foreground service); a no-op where the module is absent. */
function bindServiceOnce(): void {
  if (serviceBound) return;
  serviceBound = true;
  const port = nativeCallService();
  if (port) bindCallService(port, callState, { hangUp: () => void hangUp(), setMuted });
}

export async function startCall(
  pairing: Z0Pairing,
  context?: Record<string, unknown>,
): Promise<void> {
  if (startingGeneration !== null) return;
  if (active && active.state.phase !== "idle" && active.state.phase !== "error") return;
  const gen = ++callGeneration;
  startingGeneration = gen;
  try {
    await releaseCapture;
    if (gen !== callGeneration) return;
    callCaption.set(null);
    const micGranted = await requestCallPermissions();
    if (gen !== callGeneration) return;
    if (!micGranted) {
      callState.set({
        ...IDLE,
        phase: "error",
        note: "Microphone permission is required for z0live calls.",
      });
      voicePhase.set("error");
      return;
    }
    bindServiceOnce();
    const voice: ContinuousVoice = new ContinuousVoice(
      createBrokerIO(pairing, {
        changed: (next) => {
          if (active !== voice) return;
          callState.set(next);
          voicePhase.set(next.phase);
        },
        caption: (role, text, final) => {
          if (active !== voice) return;
          if (!text.trim())
            callCaption.set((previous) =>
              previous?.role === role && !previous.final ? null : previous,
            );
          else callCaption.set({ role, text, final });
        },
      }),
    );
    active = voice;
    await voice.start(context);
  } finally {
    if (startingGeneration === gen) startingGeneration = null;
  }
}

export function setMuted(muted: boolean): void {
  active?.mute(muted);
}

export async function hangUp(): Promise<void> {
  callGeneration += 1;
  startingGeneration = null;
  drivingMode.set(false);
  const voice = active;
  active = null;
  callState.set(IDLE);
  voicePhase.set("idle");
  callCaption.set(null);
  if (!voice) {
    await releaseCapture;
    return;
  }
  const stopPromise = voice.stop(undefined, { waitForRemote: false });
  releaseCapture = releaseCapture.then(
    () => stopPromise,
    () => stopPromise,
  );
  await stopPromise;
}
