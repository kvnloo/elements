/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useNavigation } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { AgentOrb } from "./AgentOrb";
import { callCaption, callState, hangUp, setMuted, startCall } from "./call-controller";
import { OrbMotionProvider } from "./OrbMotion";
import {
  clearPairing,
  loadPairing,
  parsePairingLink,
  savePairing,
  type Z0Pairing,
} from "./pairing";
import { voiceLanesFrame } from "./voice-lanes";
import { voiceOrbPhase } from "./voice-orb";

const CAPTIONS = {
  idle: "Ready",
  connecting: "Connecting",
  listening: "Listening",
  hearing: "Hearing",
  thinking: "Thinking",
  speaking: "Speaking",
  error: "Call ended",
} as const;

type PairingState =
  | { readonly kind: "loading" }
  | { readonly kind: "unpaired" }
  | { readonly kind: "paired"; readonly pairing: Z0Pairing };

/** Call mode: tap Call, talk to the z0live broker over WebRTC, see the orb and captions, hang up. */
export function Z0CallScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [pairing, setPairing] = useState<PairingState>({ kind: "loading" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the pairing credential from secure storage once on mount.
  useEffect(() => {
    void loadPairing().then((value) =>
      setPairing(value ? { kind: "paired", pairing: value } : { kind: "unpaired" }),
    );
  }, []);
  // Leaving the screen is hanging up: a call never outlives the surface that shows it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the microphone and broker session on unmount.
  useEffect(() => () => void hangUp(), []);
  const close = useCallback(() => {
    void hangUp().finally(() => navigation.goBack());
  }, [navigation]);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#000",
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 16,
        paddingHorizontal: 20,
      }}
    >
      {pairing.kind === "loading" ? null : pairing.kind === "unpaired" ? (
        <PairingForm
          onPaired={(value) => setPairing({ kind: "paired", pairing: value })}
          onClose={close}
        />
      ) : (
        <Call
          pairing={pairing.pairing}
          onClose={close}
          onUnpair={() => void clearPairing().then(() => setPairing({ kind: "unpaired" }))}
        />
      )}
    </View>
  );
}

function PairingForm({
  onPaired,
  onClose,
}: {
  onPaired(pairing: Z0Pairing): void;
  onClose(): void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    const parsed = parsePairingLink(text);
    if (!parsed) {
      setError("That is not a z0live pairing link for a tailnet (https, .ts.net).");
      return;
    }
    void savePairing(parsed).then(() => onPaired(parsed));
  };
  return (
    <View style={{ flex: 1, gap: 16, justifyContent: "center" }}>
      <Text className="text-xl font-t3-bold text-white">Pair z0live</Text>
      <Text className="text-white/70">
        Run `z0live pair t3code` on the desktop and paste the z0live://pair link. It is stored
        encrypted on this device.
      </Text>
      <AppTextInput
        value={text}
        onChangeText={(value) => {
          setText(value);
          setError(null);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        placeholder="z0live://pair?url=...&token=..."
        className="rounded-lg border border-white/30 p-3"
        style={{ backgroundColor: "#171717", color: "#ffffff" }}
      />
      {error ? <Text className="text-red-400">{error}</Text> : null}
      <Pressable accessibilityRole="button" onPress={submit} className="rounded-full bg-white p-4">
        <Text className="text-center font-t3-bold text-black">Pair</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onClose} className="p-3">
        <Text className="text-center text-white/70">Cancel</Text>
      </Pressable>
    </View>
  );
}

function Call({
  pairing,
  onClose,
  onUnpair,
}: {
  pairing: Z0Pairing;
  onClose(): void;
  onUnpair(): void;
}) {
  const state = callState.useStore((value) => value);
  const caption = callCaption.useStore((value) => value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the WebRTC call (native mic + broker session) when the screen shows.
  useEffect(() => {
    void startCall(pairing);
  }, [pairing]);
  const label = CAPTIONS[state.phase];
  const lanes = Object.entries(voiceLanesFrame(state, state.brokerSessionId).board.lanes);
  const ended = state.phase === "error" || state.phase === "idle";
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16 }}>
        <OrbMotionProvider>
          <AgentOrb size="hero" phase={voiceOrbPhase(state.phase)} label={`z0live ${label}`} />
        </OrbMotionProvider>
        <Text accessibilityLiveRegion="polite" className="text-lg text-white">
          {label}
          {state.muted ? " · Muted" : ""}
        </Text>
        {lanes.length > 0 ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}
          >
            {lanes.map(([lane, status]) => (
              <Text
                key={lane}
                className="rounded-full border border-white/30 px-3 py-1 text-xs text-white/80"
              >
                {lane} · {status}
              </Text>
            ))}
          </View>
        ) : null}
        <ScrollView style={{ maxHeight: 140, alignSelf: "stretch" }}>
          <Text
            className={
              caption?.role === "user" ? "text-center text-white/60" : "text-center text-white"
            }
          >
            {caption?.text ?? ""}
          </Text>
        </ScrollView>
        {state.note ? <Text className="text-center text-amber-300">{state.note}</Text> : null}
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: state.muted }}
          disabled={ended}
          onPress={() => setMuted(!state.muted)}
          className="flex-1 rounded-full border border-white/40 p-4"
        >
          <Text className="text-center text-white">{state.muted ? "Unmute" : "Mute"}</Text>
        </Pressable>
        {ended ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void startCall(pairing)}
            className="flex-1 rounded-full bg-white p-4"
          >
            <Text className="text-center font-t3-bold text-black">Call again</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          className="flex-1 rounded-full bg-red-600 p-4"
        >
          <Text className="text-center font-t3-bold text-white">{ended ? "Close" : "Hang up"}</Text>
        </Pressable>
      </View>
      {ended ? (
        <Pressable accessibilityRole="button" onPress={onUnpair} className="mt-3 p-2">
          <Text className="text-center text-xs text-white/50">Forget this z0live pairing</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
