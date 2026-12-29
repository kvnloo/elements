/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { drivingMode } from "./actions/drivingMode";
import { registerZ0ActionEnv, type Z0DestinationRoute } from "./actions/z0Action";
import { AgentOrb } from "./AgentOrb";
import { fetchBrokerLanes } from "./broker-io";
import { OrbStylePills, OrbThemePills } from "./call/OrbPills";
import { PairingForm } from "./call/PairingForm";
import { buildCallContextPayload, type Z0CallThreadContext } from "./call-context";
import { callCaption, callState, hangUp, setMuted, startCall } from "./call-controller";
import { setVoiceHighRefreshRate } from "./call-service";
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
import { clearPairing, loadPairing, type Z0Pairing } from "./pairing";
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

function impactHaptic(reducedMotion: boolean, style: Haptics.ImpactFeedbackStyle): void {
  if (!reducedMotion) void Haptics.impactAsync(style).catch(() => {});
}

/** Call mode: frameless Bidi voice screen with thread attach, 120Hz lock, and eyes-free driving mode. */
export function Z0CallScreen({ route }: Z0CallScreenProps) {
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const closingRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const { themeAppearance, themeVariables, setThemeMode } = useAppearancePreferences();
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers phone-side voice tool actions while call screen is focused.
  useEffect(() => {
    if (!isFocused) return;
    return registerZ0ActionEnv({
      setThemeMode,
      navigate: (routeName: Z0DestinationRoute) => {
        (navigation.navigate as (screen: string) => void)(routeName);
      },
    });
  }, [isFocused, navigation, setThemeMode]);

  // Leaving or covering the screen hangs up; app-backgrounding preserves focus so the
  // Android foreground service can maintain an intentional background call.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the microphone and broker session on navigation blur or unmount.
  useEffect(() => {
    const unsubscribeBlur = navigation.addListener("blur", () => {
      void hangUp();
    });
    return () => {
      unsubscribeBlur();
      void hangUp();
    };
  }, [navigation]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- locks Android display refresh rate to max (120Hz on S25) while the call screen is focused and foregrounded.
  useEffect(() => {
    if (!isFocused) {
      void setVoiceHighRefreshRate(false);
      return;
    }
    void setVoiceHighRefreshRate(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", (nextState) => {
      void setVoiceHighRefreshRate(nextState === "active");
    });
    return () => {
      subscription.remove();
      void setVoiceHighRefreshRate(false);
    };
  }, [isFocused]);

  const close = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    void hangUp().finally(() => {
      if (closingRef.current && navigation.isFocused() && navigation.canGoBack()) {
        navigation.goBack();
        return;
      }
      closingRef.current = false;
      setClosing(false);
    });
  };
  const updateOrbStyle = (next: VoiceOrbStyle) => {
    setOrbStyle(next);
    void saveOrbStyle(next);
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: themeVariables["--color-screen"],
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
          isDraft={isDraft}
          isFocused={isFocused}
          closing={closing}
          orbStyle={orbStyle}
          themeAppearance={themeAppearance}
          onChangeOrbStyle={updateOrbStyle}
          onClose={close}
          onUnpair={() => void clearPairing().then(() => setPairing({ kind: "unpaired" }))}
        />
      )}
      <EyesFreeOverlay onClose={close} />
    </View>
  );
}

function Call({
  pairing,
  callContext,
  threadTarget,
  attachedThreadId,
  isDraft,
  isFocused,
  closing,
  orbStyle,
  themeAppearance,
  onChangeOrbStyle,
  onClose,
  onUnpair,
}: {
  pairing: Z0Pairing;
  callContext?: Z0CallThreadContext;
  threadTarget?: Z0CallRouteParams;
  attachedThreadId?: string;
  isDraft: boolean;
  isFocused: boolean;
  closing: boolean;
  orbStyle: VoiceOrbStyle;
  themeAppearance: "light" | "dark";
  onChangeOrbStyle(next: VoiceOrbStyle): void;
  onClose(): void;
  onUnpair(): void;
}) {
  const state = callState.useStore((value) => value);
  const caption = callCaption.useStore((value) => value);
  const reducedMotion = useReducedMotion();
  const { themeVariables } = useAppearancePreferences();
  const [surfaceFailed, setSurfaceFailed] = useState(false);
  const [laneSample, setLaneSample] = useState<Z0LiveLanes | undefined>(undefined);
  const callPayload = useMemo(() => {
    const t3Payload = isDraft ? undefined : buildT3CallContext(threadTarget);
    const richPayload = buildCallContextPayload(callContext);
    if (!t3Payload && !richPayload) return undefined;
    return { ...richPayload, ...t3Payload };
  }, [threadTarget, callContext, isDraft]);

  const autoStartedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the WebRTC call (native mic + broker session) once when the focused screen shows.
  useEffect(() => {
    if (!isFocused || closing || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void startCall(pairing, callPayload);
  }, [isFocused, closing, pairing, callPayload]);

  const sessionId = state.brokerSessionId;
  const callLive = sessionId !== undefined && state.phase !== "idle" && state.phase !== "error";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls GET /v1/lanes/status at 1 Hz while the call screen is focused and a broker session is live.
  useEffect(() => {
    if (!isFocused || !callLive || !sessionId) return;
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
  }, [isFocused, callLive, pairing, sessionId]);

  const label = CAPTIONS[state.phase];
  const frame = voiceLanesFrame(state, sessionId, callLive ? laneSample : undefined);
  const lanes = Object.entries(frame.board.lanes);
  const ended = state.phase === "error" || state.phase === "idle";
  const kitOrb = orbStyle.orb === "classic" || surfaceFailed ? null : orbStyle.orb;
  const followAppTheme = orbStyle.followAppTheme !== false;
  const activeKitTheme = followAppTheme
    ? resolveVoiceKitThemeForApp(themeAppearance, "off")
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
    setSurfaceFailed(false);
    onChangeOrbStyle({ ...orbStyle, orb });
  };
  const selectTheme = (theme: KitTheme | "auto") => {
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
            backgroundColor: themeColorWithAlpha(cardBg, 0.72),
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
            backgroundColor: themeColorWithAlpha(cardBg, 0.85),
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

        {lanes.length > 0 ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}
          >
            {lanes.map(([lane, status]) => (
              <View
                key={lane}
                style={{
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: border,
                  backgroundColor: themeColorWithAlpha(cardBg, 0.68),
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
            reducedMotion={reducedMotion}
            onSelect={selectTheme}
          />
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: state.muted }}
            disabled={ended}
            onPress={() => {
              impactHaptic(reducedMotion, Haptics.ImpactFeedbackStyle.Light);
              setMuted(!state.muted);
            }}
            style={{
              flex: 1,
              minHeight: 50,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: state.muted ? primary : border,
              backgroundColor: state.muted
                ? themeColorWithAlpha(primary, 0.22)
                : themeColorWithAlpha(cardBg, 0.78),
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

          {ended && !closing ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                impactHaptic(reducedMotion, Haptics.ImpactFeedbackStyle.Medium);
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
              impactHaptic(reducedMotion, Haptics.ImpactFeedbackStyle.Medium);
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
        </View>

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

/** High-contrast eyes-free driving overlay: 96pt buttons, hold status area to exit. */
function EyesFreeOverlay({ onClose }: { onClose(): void }) {
  const on = drivingMode.useStore((value) => value);
  const state = callState.useStore((value) => value);
  const caption = callCaption.useStore((value) => value);
  const insets = useSafeAreaInsets();
  if (!on) return null;
  const live = state.phase !== "idle" && state.phase !== "error";

  return (
    <View
      accessibilityViewIsModal
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: "#000",
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          paddingHorizontal: 24,
          gap: 24,
          zIndex: 20,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Driving mode on. Hold to turn off."
        delayLongPress={600}
        onLongPress={() => drivingMode.set(false)}
        style={{ flex: 1, justifyContent: "center", gap: 20 }}
      >
        <Text style={{ color: "#fff", fontSize: 44, fontWeight: "800" }}>
          {CAPTIONS[state.phase]}
        </Text>
        {caption ? (
          <Text numberOfLines={4} style={{ color: "#ffd60a", fontSize: 28, lineHeight: 36 }}>
            {caption.text}
          </Text>
        ) : null}
        <Text style={{ color: "#9a9a9a", fontSize: 18 }}>Driving mode · hold to exit</Text>
      </Pressable>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <DrivingActionButton
          label={state.muted ? "Unmute" : "Mute"}
          onPress={() => setMuted(!state.muted)}
          disabled={!live}
        />
        <DrivingActionButton label={live ? "End call" : "Close"} onPress={onClose} danger />
      </View>
    </View>
  );
}

function DrivingActionButton(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={{
        flex: 1,
        minHeight: 96,
        borderRadius: 24,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.danger ? "#ff453a" : "#fff",
        opacity: props.disabled ? 0.35 : 1,
      }}
    >
      <Text style={{ color: props.danger ? "#fff" : "#000", fontSize: 28, fontWeight: "800" }}>
        {props.label}
      </Text>
    </Pressable>
  );
}
