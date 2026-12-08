/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import { resolveVelocityScrub } from "@t3tools/z0-gestures/velocity-scrub";
import { useEffect, useMemo, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { AgentOrb } from "./AgentOrb";
import { checkBroker, fetchBrokerLanes } from "./broker-io";
import { buildCallContextPayload, type Z0CallThreadContext } from "./call-context";
import { useActiveSpark } from "./sparks/sparkContextStore";
import { buildSparkVoiceContext } from "./sparks/sparksHelpers";
import { callCaption, callState, hangUp, setMuted, startCall } from "./call-controller";
import { setVoiceHighRefreshRate } from "./call-service";
import { Z0BottomThumbDock } from "./gestures/Z0BottomThumbDock";
import { useZ0Handedness } from "./gestures/useZ0Handedness";
import { z0Haptics } from "./gestures/z0Haptics";
import { Z0LiquidGlassView } from "./glass/Z0LiquidGlassView";
import { drivingMode } from "./actions/drivingMode";
import { colorWithAlphaHex } from "./glass/windowGlass";
import { OrbMotionProvider } from "./OrbMotion";
import {
  DEFAULT_ORB_STYLE,
  loadOrbStyle,
  resolveVoiceKitThemeForApp,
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

/** Call mode: theme-matched voice screen over glass backdrop with bottom thumb-zone dock. */
export function Z0CallScreen({ route }: Z0CallScreenProps) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const {
    themeAppearance,
    themeVariables,
    glassRootColor,
    windowGlass,
    windowGlassAvailable,
    windowGlassMaterial,
    windowGlassIntensity,
  } = useAppearancePreferences();
  const callContext = route?.params?.callContext;
  const [pairing, setPairing] = useState<PairingState>({ kind: "loading" });
  const [orbStyle, setOrbStyle] = useState<VoiceOrbStyle>(DEFAULT_ORB_STYLE);
  const isDraft = route?.params?.draft === true || callContext?.screen === "draft-thread";
  const threadTarget = isDraft
    ? undefined
    : (readThreadTargetParams(route?.params) ??
      (callContext?.threadId
        ? readThreadTargetParams({
            threadId: callContext.threadId,
            environmentId: callContext.environmentId,
          })
        : undefined));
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

  const screenBg = glassRootColor ?? themeVariables["--color-screen"];

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: screenBg,
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 16,
        paddingHorizontal: 20,
      }}
    >
      {windowGlassAvailable && windowGlass !== "off" ? (
        <Z0LiquidGlassView
          kind="backdrop"
          preset={windowGlass}
          material={windowGlassMaterial}
          appearance={themeAppearance}
          intensity={windowGlassIntensity}
          blurRadius={24}
          tintColor={screenBg}
          accentColor={themeVariables["--color-primary"]}
          reduceMotion={reducedMotion}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      ) : null}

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
          isDraft={isDraft}
          orbStyle={orbStyle}
          themeAppearance={themeAppearance}
          windowGlass={windowGlass}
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
  const { themeVariables } = useAppearancePreferences();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  // Saves only a link whose broker answers with this token, so a typo never becomes a dead pairing.
  const pair = async (input: string) => {
    const parsed = parsePairingLink(input);
    if (!parsed) {
      setError("No z0live://pair link for a tailnet (https, .ts.net) found.");
      return;
    }
    setChecking(true);
    setError(null);
    const check = await checkBroker(parsed);
    setChecking(false);
    if (!check.ok) {
      setError(check.reason);
      return;
    }
    await savePairing(parsed);
    onPaired(parsed);
  };
  const pasteAndPair = async () => {
    const clip = await Clipboard.getStringAsync().catch(() => "");
    setText(clip);
    await pair(clip);
  };

  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-input-border"];
  const inputBg = themeVariables["--color-input"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const dangerFg = themeVariables["--color-danger-foreground"];

  return (
    <View style={{ flex: 1, gap: 16, justifyContent: "center" }}>
      <Text className="text-xl font-t3-bold" style={{ color: foreground }}>
        Pair z0live
      </Text>
      <Text style={{ color: muted }}>
        Run `z0live pair t3code` on the desktop, copy its output, then tap Paste & pair. The link is
        checked against the desktop and stored encrypted on this device.
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={checking}
        onPress={() => void pasteAndPair()}
        style={{
          minHeight: 56,
          borderRadius: 999,
          backgroundColor: primary,
          justifyContent: "center",
          paddingHorizontal: 20,
          paddingVertical: 16,
          opacity: checking ? 0.6 : 1,
        }}
      >
        <Text className="text-center font-t3-bold" style={{ color: primaryFg }}>
          {checking ? "Checking z0live…" : "Paste & pair"}
        </Text>
      </Pressable>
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
        className="rounded-xl border p-3.5"
        style={{
          minHeight: 48,
          backgroundColor: inputBg,
          borderColor: border,
          color: foreground,
        }}
      />
      {error ? <Text style={{ color: dangerFg }}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        disabled={checking || !text}
        onPress={() => void pair(text)}
        style={{
          minHeight: 48,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: border,
          justifyContent: "center",
          paddingHorizontal: 20,
          paddingVertical: 14,
          opacity: checking || !text ? 0.5 : 1,
        }}
      >
        <Text className="text-center font-t3-bold" style={{ color: foreground }}>
          Pair pasted link
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={{ minHeight: 44, justifyContent: "center", padding: 12 }}
      >
        <Text className="text-center" style={{ color: muted }}>
          Cancel
        </Text>
      </Pressable>
    </View>
  );
}

function Call({
  pairing,
  callContext,
  threadTarget,
  attachedThreadId,
  isDraft,
  orbStyle,
  themeAppearance,
  windowGlass,
  onChangeOrbStyle,
  onClose,
  onUnpair,
}: {
  pairing: Z0Pairing;
  callContext?: Z0CallThreadContext;
  threadTarget?: Z0CallRouteParams;
  attachedThreadId?: string;
  isDraft: boolean;
  orbStyle: VoiceOrbStyle;
  themeAppearance: "light" | "dark";
  windowGlass: string;
  onChangeOrbStyle(next: VoiceOrbStyle): void;
  onClose(): void;
  onUnpair(): void;
}) {
  const state = callState.useStore((value) => value);
  const caption = callCaption.useStore((value) => value);
  const reducedMotion = useReducedMotion();
  const { themeVariables } = useAppearancePreferences();
  const { side, toggleSide } = useZ0Handedness();
  const [surfaceFailed, setSurfaceFailed] = useState(false);
  const [laneSample, setLaneSample] = useState<Z0LiveLanes | undefined>(undefined);
  const activeSpark = useActiveSpark();
  const callPayload = useMemo(() => {
    const t3Payload = isDraft ? undefined : buildT3CallContext(threadTarget);
    const richPayload = buildCallContextPayload(callContext);
    const sparkPayload = activeSpark ? buildSparkVoiceContext(activeSpark) : undefined;
    if (!t3Payload && !richPayload && !sparkPayload) return undefined;
    return { ...richPayload, ...t3Payload, ...sparkPayload };
  }, [threadTarget, callContext, isDraft, activeSpark]);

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
  // Which brain answers: "gpt-live-1-codex · bidi" (subscription) or the Realtime fallback.
  const route =
    callLive && state.model && state.transport ? `${state.model} · ${state.transport}` : "";
  const frame = voiceLanesFrame(state, sessionId, callLive ? laneSample : undefined);
  const lanes = Object.entries(frame.board.lanes);
  const ended = state.phase === "error" || state.phase === "idle";
  const kitOrb = orbStyle.orb === "classic" || surfaceFailed ? null : orbStyle.orb;
  const followAppTheme = orbStyle.followAppTheme !== false;
  const activeKitTheme = followAppTheme
    ? resolveVoiceKitThemeForApp(themeAppearance, windowGlass)
    : orbStyle.theme;

  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const dangerBg = themeVariables["--color-danger"];
  const dangerFg = themeVariables["--color-danger-foreground"];
  const dangerBorder = themeVariables["--color-danger-border"];
  const warningFg = themeVariables["--color-warning-foreground"];

  const selectOrb = (orb: VoiceOrbOption) => {
    z0Haptics.tick(reducedMotion);
    setSurfaceFailed(false);
    onChangeOrbStyle({ ...orbStyle, orb });
  };
  const selectTheme = (theme: KitTheme | "auto") => {
    z0Haptics.tick(reducedMotion);
    setSurfaceFailed(false);
    if (theme === "auto") {
      onChangeOrbStyle({ ...orbStyle, followAppTheme: true });
    } else {
      onChangeOrbStyle({ ...orbStyle, theme, followAppTheme: false });
    }
  };

  const attachmentLabel = isDraft
    ? "Draft · Unattached"
    : callContext?.title || callContext?.project
      ? `Attached · ${[callContext.project, callContext.title].filter(Boolean).join(" · ")}`
      : attachedThreadId
        ? `Attached · ${attachedThreadId}`
        : "Unattached voice session";

  return (
    <View style={{ flex: 1, gap: 12 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          paddingTop: 4,
        }}
      >
        <View
          style={{
            flexShrink: 1,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: border,
            backgroundColor: colorWithAlphaHex(cardBg, 0.72),
            paddingHorizontal: 12,
            paddingVertical: 5,
          }}
        >
          <Text numberOfLines={1} style={{ color: muted, fontSize: 12 }}>
            {attachmentLabel}
          </Text>
        </View>
        <Pressable
          testID="z0-driving-mode-button"
          accessibilityRole="button"
          accessibilityLabel="Enter Driving mode"
          onPress={() => drivingMode.set(true)}
          style={({ pressed }) => ({
            borderRadius: 999,
            borderWidth: 1,
            borderColor: border,
            backgroundColor: colorWithAlphaHex(cardBg, 0.85),
            paddingHorizontal: 12,
            paddingVertical: 5,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ color: foreground, fontSize: 12, fontWeight: "600" }}>Driving</Text>
        </Pressable>
      </View>

      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14 }}>
        {kitOrb ? (
          <VoiceLanesSurface
            key={`${kitOrb}:${activeKitTheme}:${reducedMotion}`}
            orb={kitOrb}
            theme={activeKitTheme}
            reduce={reducedMotion}
            frame={frame}
            onFailure={() => setSurfaceFailed(true)}
          />
        ) : (
          <OrbMotionProvider>
            <AgentOrb size="hero" phase={voiceOrbPhase(state.phase)} label={`z0live ${label}`} />
          </OrbMotionProvider>
        )}

        <Text
          accessibilityLiveRegion="polite"
          className="text-lg font-t3-bold"
          style={{ color: foreground }}
        >
          {label}
          {state.muted ? " · Muted" : ""}
        </Text>

        {lanes.length > 0 || route ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}
          >
            {route ? (
              <View
                accessibilityLabel={`Voice route ${route}`}
                style={{
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: border,
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                }}
              >
                <Text style={{ color: muted, fontSize: 12 }}>{route}</Text>
              </View>
            ) : null}
            {lanes.map(([lane, status]) => (
              <View
                key={lane}
                style={{
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: border,
                  backgroundColor: colorWithAlphaHex(cardBg, 0.68),
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                }}
              >
                <Text style={{ color: muted, fontSize: 12 }}>
                  {lane} · {status}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <ScrollView style={{ maxHeight: 120, alignSelf: "stretch" }}>
          <Text
            className="text-center text-base"
            style={{ color: caption?.role === "user" ? muted : foreground }}
          >
            {caption?.text ?? ""}
          </Text>
        </ScrollView>

        {state.note ? (
          <Text className="text-center text-sm" style={{ color: warningFg }}>
            {state.note}
          </Text>
        ) : null}
      </View>

      {/* Bottom thumb zone: Swype scrub orb style & theme strips + handedness-aware call dock */}
      <View style={{ gap: 10 }}>
        <OrbStylePills
          options={VOICE_ORB_OPTIONS}
          selected={orbStyle.orb}
          reducedMotion={reducedMotion}
          onSelect={selectOrb}
        />
        {orbStyle.orb !== "classic" ? (
          <OrbThemePills
            themes={VOICE_THEME_OPTIONS}
            followAppTheme={followAppTheme}
            selected={activeKitTheme}
            onSelect={selectTheme}
          />
        ) : null}

        <Z0BottomThumbDock>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Switch thumb layout (currently ${side})`}
            onPress={() => {
              z0Haptics.tick(reducedMotion);
              toggleSide();
            }}
            style={{
              minWidth: 44,
              minHeight: 48,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: border,
              backgroundColor: colorWithAlphaHex(cardBg, 0.72),
              paddingHorizontal: 12,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ color: muted, fontSize: 11, fontWeight: "700" }}>
              {side === "left" ? "L" : "R"}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: state.muted }}
            disabled={ended}
            onPress={() => {
              z0Haptics.detent(reducedMotion);
              setMuted(!state.muted);
            }}
            style={{
              flex: 1,
              minHeight: 50,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: state.muted ? primary : border,
              backgroundColor: state.muted
                ? colorWithAlphaHex(primary, 0.22)
                : colorWithAlphaHex(cardBg, 0.78),
              justifyContent: "center",
              paddingHorizontal: 14,
              opacity: ended ? 0.45 : 1,
            }}
          >
            <Text
              className="text-center font-t3-bold"
              style={{ color: state.muted ? primary : foreground }}
            >
              {state.muted ? "Unmute" : "Mute"}
            </Text>
          </Pressable>

          {ended ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                z0Haptics.confirm(reducedMotion);
                void startCall(pairing, callPayload);
              }}
              style={{
                flex: 1,
                minHeight: 50,
                borderRadius: 999,
                backgroundColor: primary,
                justifyContent: "center",
                paddingHorizontal: 14,
              }}
            >
              <Text className="text-center font-t3-bold" style={{ color: primaryFg }}>
                Call again
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              z0Haptics.confirm(reducedMotion);
              onClose();
            }}
            style={{
              flex: 1,
              minHeight: 50,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: dangerBorder,
              backgroundColor: dangerBg,
              justifyContent: "center",
              paddingHorizontal: 14,
            }}
          >
            <Text className="text-center font-t3-bold" style={{ color: dangerFg }}>
              {ended ? "Close" : "Hang up"}
            </Text>
          </Pressable>
        </Z0BottomThumbDock>

        {ended ? (
          <Pressable
            accessibilityRole="button"
            onPress={onUnpair}
            style={{ minHeight: 44, justifyContent: "center", padding: 8 }}
          >
            <Text className="text-center text-xs" style={{ color: muted }}>
              Forget this z0live pairing
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function OrbStylePills({
  options,
  selected,
  reducedMotion,
  onSelect,
}: {
  options: readonly VoiceOrbOption[];
  selected: VoiceOrbOption;
  reducedMotion: boolean;
  onSelect(orb: VoiceOrbOption): void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const [scrubStartX, setScrubStartX] = useState<number | null>(null);
  const [scrubStartTs, setScrubStartTs] = useState(0);
  const [scrubStartIndex, setScrubStartIndex] = useState(0);

  const primary = themeVariables["--color-primary"];
  const primaryFg = themeVariables["--color-primary-foreground"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const muted = themeVariables["--color-foreground-muted"];

  const selectedIndex = Math.max(0, options.indexOf(selected));

  return (
    <View
      onTouchStart={(event) => {
        setScrubStartX(event.nativeEvent.pageX);
        setScrubStartTs(Date.now());
        setScrubStartIndex(selectedIndex);
      }}
      onTouchMove={(event) => {
        if (scrubStartX === null) return;
        const dx = event.nativeEvent.pageX - scrubStartX;
        const dtSec = Math.max(0.016, (Date.now() - scrubStartTs) / 1000);
        const result = resolveVelocityScrub({
          startIndex: scrubStartIndex,
          deltaPx: dx,
          count: options.length,
          velocityPxPerSec: dx / dtSec,
          previousIndex: selectedIndex,
          basePxPerStep: 52,
        });
        const nextOption = options[result.index];
        if (nextOption && result.crossedDetent) {
          z0Haptics.tick(reducedMotion);
          onSelect(nextOption);
        }
      }}
      onTouchEnd={() => setScrubStartX(null)}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ maxHeight: 46, flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 4, alignItems: "center" }}
      >
        {options.map((option) => {
          const active = option === selected;
          return (
            <Pressable
              key={option}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect(option)}
              style={{
                minHeight: 44,
                minWidth: 44,
                justifyContent: "center",
                borderRadius: 999,
                borderWidth: 1,
                borderColor: active ? primary : border,
                backgroundColor: active ? primary : colorWithAlphaHex(cardBg, 0.72),
                paddingHorizontal: 14,
                paddingVertical: 10,
              }}
            >
              <Text className="text-xs font-t3-bold" style={{ color: active ? primaryFg : muted }}>
                {ORB_LABELS[option]}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function OrbThemePills({
  themes,
  followAppTheme,
  selected,
  onSelect,
}: {
  themes: readonly KitTheme[];
  followAppTheme: boolean;
  selected: KitTheme;
  onSelect(theme: KitTheme | "auto"): void;
}) {
  const { themeVariables } = useAppearancePreferences();
  const primary = themeVariables["--color-primary"];
  const border = themeVariables["--color-border"];
  const cardBg = themeVariables["--color-card"];
  const foreground = themeVariables["--color-foreground"];
  const muted = themeVariables["--color-foreground-muted"];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ maxHeight: 46, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 4, alignItems: "center" }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: followAppTheme }}
        onPress={() => onSelect("auto")}
        style={{
          minHeight: 44,
          minWidth: 44,
          justifyContent: "center",
          borderRadius: 999,
          borderWidth: 1,
          borderColor: followAppTheme ? primary : border,
          backgroundColor: followAppTheme
            ? colorWithAlphaHex(primary, 0.22)
            : colorWithAlphaHex(cardBg, 0.65),
          paddingHorizontal: 12,
          paddingVertical: 10,
        }}
      >
        <Text
          className="text-xs font-t3-bold"
          style={{ color: followAppTheme ? foreground : muted }}
        >
          Auto theme
        </Text>
      </Pressable>

      {themes.map((theme) => {
        const active = !followAppTheme && theme === selected;
        return (
          <Pressable
            key={theme}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(theme)}
            style={{
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? primary : border,
              backgroundColor: active
                ? colorWithAlphaHex(primary, 0.22)
                : colorWithAlphaHex(cardBg, 0.65),
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}
          >
            <Text
              className="text-xs"
              style={{
                color: active ? foreground : muted,
                fontWeight: active ? "700" : "500",
              }}
            >
              {theme}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
