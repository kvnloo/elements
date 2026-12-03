import { ContinuousVoice, type VoiceState } from "./continuous-voice";
import { createBrokerIO } from "./broker-io";
import { bindCallService, nativeCallService, requestNotificationPermission } from "./call-service";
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
  if (active && active.state.phase !== "idle" && active.state.phase !== "error") return;
  callCaption.set(null);
  bindServiceOnce();
  await requestNotificationPermission();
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
}

export function setMuted(muted: boolean): void {
  active?.mute(muted);
}

export async function hangUp(): Promise<void> {
  const voice = active;
  if (!voice) return;
  await voice.stop();
  if (active === voice) {
    active = null;
    callState.set(IDLE);
    voicePhase.set("idle");
    callCaption.set(null);
  }
}
