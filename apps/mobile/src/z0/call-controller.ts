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

function safeSet<T>(store: { set(value: T): void }, value: T): void {
  try {
    store.set(value);
  } catch {
    // Subscriber exceptions (e.g. native foreground-service errors) must never abort call teardown.
  }
}

function chainStop(voice: ContinuousVoice): Promise<void> {
  let rawStop: Promise<void>;
  try {
    rawStop = Promise.resolve(voice.stop(undefined, { waitForRemote: false }));
  } catch {
    rawStop = Promise.resolve();
  }
  const settledStop = rawStop.then(
    () => undefined,
    () => undefined,
  );
  releaseCapture = releaseCapture.then(
    () => settledStop,
    () => settledStop,
  );
  return releaseCapture;
}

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
    await releaseCapture.catch(() => undefined);
    if (gen !== callGeneration) return;
    safeSet(callCaption, null);
    const micGranted = await requestCallPermissions();
    if (gen !== callGeneration) return;
    if (!micGranted) {
      safeSet(callState, {
        ...IDLE,
        phase: "error",
        note: "Microphone permission is required for z0live calls.",
      });
      safeSet(voicePhase, "error");
      return;
    }
    bindServiceOnce();
    const voice: ContinuousVoice = new ContinuousVoice(
      createBrokerIO(pairing, {
        changed: (next) => {
          if (active !== voice) return;
          safeSet(callState, next);
          safeSet(voicePhase, next.phase);
        },
        caption: (role, text, final) => {
          if (active !== voice) return;
          if (!text.trim()) {
            try {
              callCaption.set((previous) =>
                previous?.role === role && !previous.final ? null : previous,
              );
            } catch {
              // Ignore subscriber failures.
            }
          } else {
            safeSet(callCaption, { role, text, final });
          }
        },
      }),
    );
    active = voice;
    try {
      await voice.start(context);
    } catch (error) {
      if (active === voice) {
        active = null;
        await chainStop(voice);
        if (gen === callGeneration) {
          safeSet(drivingMode, false);
          safeSet(callState, IDLE);
          safeSet(voicePhase, "idle");
          safeSet(callCaption, null);
        }
      }
      throw error;
    }
  } finally {
    if (startingGeneration === gen) startingGeneration = null;
  }
}

export function setMuted(muted: boolean): void {
  active?.mute(muted);
}

export async function hangUp(): Promise<void> {
  const hangGen = ++callGeneration;
  startingGeneration = null;
  const voice = active;
  active = null;

  if (voice) {
    await chainStop(voice);
  } else {
    await releaseCapture.catch(() => undefined);
  }

  // Only reset stores to idle if no newer startCall raced in after capture released.
  if (hangGen === callGeneration) {
    safeSet(drivingMode, false);
    safeSet(callState, IDLE);
    safeSet(voicePhase, "idle");
    safeSet(callCaption, null);
  }
}
