/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { resolveInk, submitChip } from "@t3tools/z0-phantomat/ink";
import { applyFlickDrag, applyPinch, DEFAULT_LENS, lensStrength } from "@t3tools/z0-phantomat/zoom";
import { useEffect, useState, type ReactNode } from "react";
import { TextInput, View } from "react-native";
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { Z0InkView } from "../../../modules/z0-ink";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { AgentOrb } from "../AgentOrb";
import { callCaption, callState } from "../call-controller";
import { Z0LIVE_ENABLED } from "../flag";
import { needsYouEntriesAtom } from "../needs-you/needsYouAtom";
import { needsYouItemId } from "../needs-you/needsYouItems";
import { voiceOrbPhase } from "../voice-orb";
import { measureCards } from "./cardRegistry";
import {
  dropOrb,
  phantomat,
  reconcileCards,
  REST_Z,
  setChip,
  setZoom,
  settleZoom,
  streamToCard,
  streamToDocked,
  undockOrb,
} from "./phantomatStore";

const ZOOM_LABEL = ["Dock", "Thread", "Canvas"] as const;
const ORB = 56;

/**
 * Pinch and two-finger flick drive the zoom axis (single-finger drags stay with the feed and the
 * Swype pager). Lens is 0 at rest. The orb drops onto cards; stylus ink resolves to chips or a gate.
 */
export function Z0PhantomatHost({ children, ...fixture }: HostProps) {
  if (!Z0LIVE_ENABLED) return children;
  return <Host {...fixture}>{children}</Host>;
}

interface HostProps {
  readonly children: ReactNode;
  /** Fixture seam (`z0/phantomat-demo`): replaces the live approvals and the accept call. */
  readonly entries?: ReadonlyArray<ChildThreadApproval>;
  readonly onAccept?: (entry: ChildThreadApproval) => void;
}

function Host({ children, entries: fixtureEntries, onAccept }: HostProps) {
  const z = useSharedValue(REST_Z);
  const velocity = useSharedValue(0);
  const orbX = useSharedValue(24);
  const orbY = useSharedValue(160);
  const orbStart = useSharedValue({ x: 0, y: 0 });
  const state = phantomat.useStore((s) => s);
  const call = callState.useStore((s) => s);
  const liveEntries = useAtomValue(needsYouEntriesAtom);
  const entries = fixtureEntries ?? liveEntries;
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [typed, setTyped] = useState("");

  // Streams the assistant's finished lines into the docked card only.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bridges the external call-caption store into the dock's inline updates
  useEffect(() => {
    let last = "";
    return callCaption.subscribe(() => {
      const caption = callCaption.get();
      if (!caption?.final || caption.role !== "assistant" || caption.text === last) return;
      last = caption.text;
      streamToDocked(caption.text);
    });
  }, []);

  const settle = (nextZ: number, v: number) => {
    settleZoom(nextZ, v);
    z.set(withSpring(phantomat.get().z));
  };
  const lastScale = useSharedValue(1);
  const lastY = useSharedValue(0);

  const pinch = usePinchGesture({
    onActivate: () => lastScale.set(1),
    onUpdate: (e) => {
      z.set(applyPinch(z.get(), 1 + (e.scale / lastScale.get() - 1) * 0.5));
      lastScale.set(e.scale);
      runOnJS(setZoom)(z.get());
    },
    onDeactivate: () => runOnJS(settle)(z.get(), 0),
  });
  // Two fingers only: one-finger drags belong to the feed and the Swype pager.
  const flick = usePanGesture({
    minPointers: 2,
    onActivate: () => lastY.set(0),
    onUpdate: (e) => {
      velocity.set(e.velocityY);
      z.set(applyFlickDrag(z.get(), e.translationY - lastY.get()));
      lastY.set(e.translationY);
      runOnJS(setZoom)(z.get());
    },
    onDeactivate: (e) => {
      velocity.set(0);
      runOnJS(settle)(z.get(), -e.velocityY);
    },
  });
  const zoomGesture = useSimultaneousGestures(pinch, flick);

  const orbGesture = usePanGesture({
    onActivate: () => orbStart.set({ x: orbX.get(), y: orbY.get() }),
    onUpdate: (e) => {
      orbX.set(orbStart.get().x + e.translationX);
      orbY.set(orbStart.get().y + e.translationY);
    },
    onDeactivate: (e) => runOnJS(dropOrb)({ x: e.absoluteX, y: e.absoluteY }),
  });

  // At rest velocity is 0, so strength is 0 and the host is an identity transform.
  const lensStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + lensStrength(Math.abs(velocity.get()), DEFAULT_LENS) * 0.03 }],
  }));
  const orbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: orbX.get() }, { translateY: orbY.get() }],
  }));

  const onStroke = async (stroke: Parameters<typeof resolveInk>[0]) => {
    const action = resolveInk(stroke, await measureCards());
    if (action.type === "prompt-chip") setChip(action);
    if (action.type === "gate") {
      const entry = entries.find((e) => needsYouItemId(e) === action.cardId);
      if (entry && onAccept) onAccept(entry);
      else if (entry)
        void respond({
          environmentId: entry.thread.environmentId,
          input: {
            threadId: entry.thread.threadId,
            requestId: entry.approval.requestId,
            decision: "accept",
          },
        });
    }
    reconcileCards();
  };

  const chip = state.chip;
  // Hide the floating draggable orb over thread rows when idle; show it during an active voice call,
  // when docked onto an approval card, or on the dedicated fixture route.
  const showOrb =
    fixtureEntries !== undefined || call.phase !== "idle" || state.dock.kind === "docked";
  return (
    <View style={{ flex: 1 }}>
      <GestureDetector gesture={zoomGesture}>
        <Animated.View style={[{ flex: 1 }, lensStyle]}>{children}</Animated.View>
      </GestureDetector>
      <Z0InkView
        pointerEvents="box-none"
        style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        onStroke={(e) => void onStroke(e.nativeEvent)}
      />
      <View pointerEvents="none" style={{ position: "absolute", top: 8, alignSelf: "center" }}>
        {state.z === REST_Z ? null : (
          <AppText className="text-2xs uppercase text-foreground-secondary">
            {ZOOM_LABEL[state.z] ?? ""}
          </AppText>
        )}
      </View>
      {showOrb ? (
        <GestureDetector gesture={orbGesture}>
          <Animated.View
            accessibilityLabel={
              state.dock.kind === "docked" ? "z0live orb, docked. Tap to release" : "z0live orb"
            }
            onTouchEnd={state.dock.kind === "docked" ? undockOrb : undefined}
            style={[{ position: "absolute", top: 0, left: 0, width: ORB, height: ORB }, orbStyle]}
          >
            <AgentOrb phase={voiceOrbPhase(call.phase)} size={ORB} />
          </Animated.View>
        </GestureDetector>
      ) : null}
      {chip ? (
        <View className="absolute inset-x-3 bottom-24 gap-2 rounded-[16px] border border-border bg-card-alt p-3">
          <AppText className="text-xs text-foreground-secondary">{chip.label}</AppText>
          <TextInput
            autoFocus
            value={typed}
            onChangeText={setTyped}
            placeholder="Say what to do"
            returnKeyType="send"
            className="text-foreground"
          />
          <View className="flex-row gap-2">
            <Button
              label="Send"
              tone="primary"
              size="compact"
              onPress={() => {
                const text = submitChip(chip, typed);
                if (text) streamToCard(chip.cardId, text);
                setTyped("");
                setChip(null);
              }}
            />
            <Button
              label="Dismiss"
              size="compact"
              onPress={() => {
                setTyped("");
                setChip(null);
              }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}
