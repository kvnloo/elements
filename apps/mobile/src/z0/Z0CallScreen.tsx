/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, ScrollView, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { AgentOrb } from "./AgentOrb";
import { fetchBrokerLanes } from "./broker-io";
import { buildCallContextPayload, type Z0CallThreadContext } from "./call-context";
import { callCaption, callState, hangUp, setMuted, startCall } from "./call-controller";
import { setVoiceHighRefreshRate } from "./call-service";
import { OrbMotionProvider } from "./OrbMotion";
import {
  DEFAULT_ORB_STYLE,
  loadOrbStyle,
  saveOrbStyle,
  VOICE_ORB_OPTIONS,
  VOICE_THEME_OPTIONS,
  type VoiceOrbOption,
  type VoiceOrbStyle,
} from "./orb-style";
import {
  clearPairing,
  loadPairing,
  parsePairingLink,
  savePairing,
  type Z0Pairing,
} from "./pairing";
import {
  buildT3CallContext,
  readThreadTargetParams,
  type Z0CallRouteParams,
} from "./thread-target";
import { voiceLanesFrame } from "./voice-lanes";
import type { KitTheme } from "./voice-lanes-host";
import { VoiceLanesSurface } from "./VoiceLanesSurface";
import { voiceOrbPhase } from "./voice-orb";
import type { Z0LiveLanes } from "./z0live-lanes";

const ORB_LABELS: Record<VoiceOrbOption, string> = {
  "jarvis-orb": "Jarvis",
  "ice-orb": "Ice",
  "thinking-orbs": "Lanes",
  classic: "Classic",
};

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

type Z0CallScreenProps = StaticScreenProps<
  (Z0CallRouteParams & { readonly callContext?: Z0CallThreadContext }) | undefined
>;

/** Call mode: tap Call, talk to the z0live broker over WebRTC, see the orb and captions, hang up. */
export function Z0CallScreen({ route }: Z0CallScreenProps) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { glassRootColor } = useAppearancePreferences();
  const callContext = route?.params?.callContext;
  const [pairing, setPairing] = useState<PairingState>({ kind: "loading" });
  const [orbStyle, setOrbStyle] = useState<VoiceOrbStyle>(DEFAULT_ORB_STYLE);
  const threadTarget =
    readThreadTargetParams(route?.params) ??
    (callContext?.threadId
      ? readThreadTargetParams({
          threadId: callContext.threadId,
          environmentId: callContext.environmentId,
        })
      : undefined);
  const attachedThreadId = threadTarget?.threadId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads pairing credential and saved orb preference from secure storage once on mount.
  useEffect(() => {
    void Promise.all([loadPairing(), loadOrbStyle()]).then(([savedPairing, savedStyle]) => {
      setOrbStyle(savedStyle);
      setPairing(savedPairing ? { kind: "paired", pairing: savedPairing } : { kind: "unpaired" });
    });
  }, []);
  // Leaving the screen is hanging up: a call never outlives the surface that shows it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the microphone and broker session on unmount.
  useEffect(() => () => void hangUp(), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- locks Android display refresh rate to max (120Hz on S25) while the call screen is foregrounded.
  useEffect(() => {
    void setVoiceHighRefreshRate(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", (nextState) => {
      void setVoiceHighRefreshRate(nextState === "active");
    });
    return () => {
      subscription.remove();
      void setVoiceHighRefreshRate(false);
    };
  }, []);
  const close = () => {
    void hangUp().finally(() => navigation.goBack());
  };
  const updateOrbStyle = (next: VoiceOrbStyle) => {
    setOrbStyle(next);
    void saveOrbStyle(next);
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: glassRootColor ?? "#000",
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
          callContext={callContext}
          threadTarget={threadTarget}
          attachedThreadId={attachedThreadId}
          orbStyle={orbStyle}
          onChangeOrbStyle={updateOrbStyle}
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
  callContext,
  threadTarget,
  attachedThreadId,
  orbStyle,
  onChangeOrbStyle,
  onClose,
  onUnpair,
}: {
  pairing: Z0Pairing;
  callContext?: Z0CallThreadContext;
  threadTarget?: Z0CallRouteParams;
  attachedThreadId?: string;
  orbStyle: VoiceOrbStyle;
  onChangeOrbStyle(next: VoiceOrbStyle): void;
  onClose(): void;
  onUnpair(): void;
}) {
  const state = callState.useStore((value) => value);
  const caption = callCaption.useStore((value) => value);
  const reducedMotion = useReducedMotion();
  const [surfaceFailed, setSurfaceFailed] = useState(false);
  const [laneSample, setLaneSample] = useState<Z0LiveLanes | undefined>(undefined);
  const callPayload = useMemo(() => {
    const t3Payload = buildT3CallContext(threadTarget);
    const richPayload = buildCallContextPayload(callContext);
    if (!t3Payload && !richPayload) return undefined;
    return { ...richPayload, ...t3Payload };
  }, [threadTarget, callContext]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the WebRTC call (native mic + broker session) when the screen shows.
  useEffect(() => {
    void startCall(pairing, callPayload);
  }, [pairing, callPayload]);

  const sessionId = state.brokerSessionId;
  const callLive = sessionId !== undefined && state.phase !== "idle" && state.phase !== "error";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls GET /v1/lanes/status at 1 Hz while a broker session is live.
  useEffect(() => {
    if (!callLive || !sessionId) return;
    let cancelled = false;
    let controller: AbortController | null = null;
    const poll = async () => {
      controller?.abort();
      controller = new AbortController();
      const next = await fetchBrokerLanes(pairing, sessionId, controller.signal);
      if (!cancelled && next) setLaneSample(next);
    };
    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1000);
    return () => {
      cancelled = true;
      controller?.abort();
      clearInterval(timer);
    };
  }, [callLive, pairing, sessionId]);

  const label = CAPTIONS[state.phase];
  const frame = voiceLanesFrame(state, sessionId, callLive ? laneSample : undefined);
  const lanes = Object.entries(frame.board.lanes);
  const ended = state.phase === "error" || state.phase === "idle";
  const kitOrb = orbStyle.orb === "classic" || surfaceFailed ? null : orbStyle.orb;

  const selectOrb = (orb: VoiceOrbOption) => {
    setSurfaceFailed(false);
    onChangeOrbStyle({ ...orbStyle, orb });
  };
  const selectTheme = (theme: KitTheme) => {
    setSurfaceFailed(false);
    onChangeOrbStyle({ ...orbStyle, theme });
  };

  return (
    <View style={{ flex: 1 }}>
      {callContext?.title || callContext?.project ? (
        <View style={{ alignItems: "center", paddingTop: 4 }}>
          <Text
            numberOfLines={1}
            className="rounded-full border border-white/25 px-3 py-1 text-xs text-white/80"
          >
            {[callContext.project, callContext.title].filter(Boolean).join(" · ")}
          </Text>
        </View>
      ) : null}
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16 }}>
        {kitOrb ? (
          <VoiceLanesSurface
            key={`${kitOrb}:${orbStyle.theme}:${reducedMotion}`}
            orb={kitOrb}
            theme={orbStyle.theme}
            reduce={reducedMotion}
            frame={frame}
            onFailure={() => setSurfaceFailed(true)}
          />
        ) : (
          <OrbMotionProvider>
            <AgentOrb size="hero" phase={voiceOrbPhase(state.phase)} label={`z0live ${label}`} />
          </OrbMotionProvider>
        )}
        <Text accessibilityLiveRegion="polite" className="text-lg text-white">
          {label}
          {state.muted ? " · Muted" : ""}
        </Text>
        {!callContext?.title && !callContext?.project && attachedThreadId ? (
          <Text className="rounded-full border border-white/25 px-3 py-1 text-xs text-white/75">
            Attached to thread
          </Text>
        ) : null}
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
        <ScrollView style={{ maxHeight: 120, alignSelf: "stretch" }}>
          <Text
            className={
              caption?.role === "user" ? "text-center text-white/60" : "text-center text-white"
            }
          >
            {caption?.text ?? ""}
          </Text>
        </ScrollView>
        {state.note ? <Text className="text-center text-amber-300">{state.note}</Text> : null}
        <OrbStylePills options={VOICE_ORB_OPTIONS} selected={orbStyle.orb} onSelect={selectOrb} />
        {orbStyle.orb !== "classic" ? (
          <OrbThemePills
            themes={VOICE_THEME_OPTIONS}
            selected={orbStyle.theme}
            onSelect={selectTheme}
          />
        ) : null}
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
            onPress={() => void startCall(pairing, callPayload)}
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

function OrbStylePills({
  options,
  selected,
  onSelect,
}: {
  options: readonly VoiceOrbOption[];
  selected: VoiceOrbOption;
  onSelect(orb: VoiceOrbOption): void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ maxHeight: 36, flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 4 }}
    >
      {options.map((option) => {
        const active = option === selected;
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(option)}
            className={
              active
                ? "rounded-full bg-white px-3 py-1.5"
                : "rounded-full border border-white/25 px-3 py-1.5"
            }
          >
            <Text className={active ? "text-xs font-t3-bold text-black" : "text-xs text-white/75"}>
              {ORB_LABELS[option]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function OrbThemePills({
  themes,
  selected,
  onSelect,
}: {
  themes: readonly KitTheme[];
  selected: KitTheme;
  onSelect(theme: KitTheme): void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ maxHeight: 32, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 4 }}
    >
      {themes.map((theme) => {
        const active = theme === selected;
        return (
          <Pressable
            key={theme}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(theme)}
            className={
              active
                ? "rounded-full border border-white bg-white/20 px-2.5 py-1"
                : "rounded-full border border-white/15 px-2.5 py-1"
            }
          >
            <Text className={active ? "text-xs font-t3-bold text-white" : "text-xs text-white/55"}>
              {theme}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
