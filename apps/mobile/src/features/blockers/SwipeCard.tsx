import * as Haptics from "expo-haptics";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import {
  canStartSwipeLeave,
  resolveDragLabelPresentation,
  resolveSwipeAnimationOutcome,
  resolveSwipeDragTranslation,
  resolveSwipeLeaveDistance,
  resolveSwipeRelease,
  runSwipeCardFinish,
  type SwipeSide,
  type SwipeTone,
} from "./swipe-card-logic";

const TIMING = { duration: 180, reduceMotion: ReduceMotion.System } as const;

export interface SwipeAction {
  /** Shown on the card while it is dragged, before anything is decided. */
  readonly label: string;
  readonly tone: SwipeTone;
  /** Off, the card only leans that way and shows the label, which then says why. */
  readonly enabled: boolean;
  /** Resolves false when the card must come back. */
  readonly run: () => boolean | Promise<boolean>;
}

const TONE_CLASS_NAMES = {
  good: ["bg-primary", "text-primary-foreground"],
  bad: ["bg-danger", "text-danger-foreground"],
  neutral: ["bg-secondary", "text-secondary-foreground"],
} as const;

export function SwipeCard(props: {
  readonly left: SwipeAction;
  readonly right: SwipeAction;
  readonly children: ReactNode;
  /** The card is already deciding something by itself. */
  readonly busy?: boolean;
  /** The buttons that do the same without a swipe. */
  readonly buttons: ReadonlyArray<{
    readonly label: string;
    readonly tone: "primary" | "secondary";
    readonly disabled?: boolean;
    /** Sends the card off to that side, or acts where it is. */
    readonly action: SwipeSide | (() => void);
  }>;
}) {
  const { left, right } = props;
  // From the moment a side is chosen, so nothing on the card changes while it leaves.
  const [sending, setSending] = useState(false);
  const [leaveState, setLeaveState] = useState<{
    readonly side: SwipeSide;
    readonly label: string | null;
  } | null>(null);
  const locked = sending || props.busy === true;
  const translation = useSharedValue(0);
  const width = useSharedValue(0);
  const leaving = useSharedValue(false);
  const mountedRef = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the Reanimated swipe on unmount
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAnimation(translation);
    };
  }, [translation]);

  const begin = (side: SwipeSide, label: string | null = null) => {
    Keyboard.dismiss();
    setSending(true);
    setLeaveState({ side, label });
  };
  const resetAfterCancel = () => {
    if (!mountedRef.current) return;
    leaving.set(false);
    setSending(false);
    setLeaveState(null);
    translation.set(withTiming(0, TIMING));
  };
  const finish = async (side: SwipeSide) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const action = side === "right" ? right : left;
    await runSwipeCardFinish({
      run: action.run,
      isMounted: () => mountedRef.current,
      onReset: resetAfterCancel,
    });
  };
  const leave = (side: SwipeSide, buttonLabel: string) => {
    if (!canStartSwipeLeave(locked, leaving.get())) return;
    leaving.set(true);
    begin(side, buttonLabel);
    const distance = resolveSwipeLeaveDistance(width.get());
    translation.set(
      withTiming((side === "right" ? 1 : -1) * distance, TIMING, (finished) => {
        if (resolveSwipeAnimationOutcome(finished) === "finish") runOnJS(finish)(side);
        else runOnJS(resetAfterCancel)();
      }),
    );
  };
  const rightEnabled = right.enabled;
  const leftEnabled = left.enabled;
  const gesture = usePanGesture({
    enabled: !locked,
    activeOffsetX: [-16, 16],
    failOffsetY: [-14, 14],
    onUpdate: (event) => {
      const next = resolveSwipeDragTranslation({
        leaving: leaving.value,
        translationX: event.translationX,
        leftEnabled,
        rightEnabled,
      });
      if (next !== null) translation.set(next);
    },
    onDeactivate: (event) => {
      const outcome = resolveSwipeRelease({
        leaving: leaving.value,
        canceled: event.canceled,
        cardWidth: width.value,
        translationX: event.translationX,
        velocityX: event.velocityX,
        leftEnabled,
        rightEnabled,
      });
      if (outcome.kind === "ignore") return;
      if (outcome.kind === "commit") {
        leaving.value = true;
        const { side, targetX } = outcome;
        runOnJS(begin)(side);
        translation.set(
          withTiming(targetX, TIMING, (finished) => {
            if (resolveSwipeAnimationOutcome(finished) === "finish") runOnJS(finish)(side);
            else runOnJS(resetAfterCancel)();
          }),
        );
      } else {
        translation.set(withTiming(0, TIMING));
      }
    },
  });
  const cardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translation.value },
      { rotate: `${width.value === 0 ? 0 : (translation.value / width.value) * 4}deg` },
    ],
  }));
  const rightStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, translation.value / 40)),
  }));
  const leftStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, -translation.value / 40)),
  }));

  return (
    <View className="flex-1 gap-3">
      <View
        className="flex-1 justify-end"
        onLayout={(event) => width.set(event.nativeEvent.layout.width)}
      >
        {sending ? (
          <View className="absolute inset-0 items-center justify-center">
            <AppActivityIndicator />
          </View>
        ) : null}
        <GestureDetector gesture={gesture}>
          <Animated.View
            collapsable={false}
            pointerEvents={sending ? "none" : "auto"}
            className="shrink overflow-hidden rounded-[22px] border border-border bg-card"
            style={cardStyle}
          >
            {props.children}
            <DragLabel
              action={right}
              overrideLabel={leaveState?.side === "right" ? leaveState.label : null}
              side="left"
              style={rightStyle}
            />
            <DragLabel
              action={left}
              overrideLabel={leaveState?.side === "left" ? leaveState.label : null}
              side="right"
              style={leftStyle}
            />
          </Animated.View>
        </GestureDetector>
      </View>
      <View className="flex-row gap-3">
        {props.buttons.map(({ label, tone, disabled, action }) => (
          <View key={label} className="min-w-0 flex-1">
            <Button
              label={label}
              tone={tone}
              fullWidth
              disabled={locked || disabled === true}
              onPress={() => (typeof action === "string" ? leave(action, label) : action())}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

function DragLabel(props: {
  readonly action: SwipeAction;
  readonly overrideLabel: string | null;
  readonly side: SwipeSide;
  readonly style: ReturnType<typeof useAnimatedStyle>;
}) {
  const { label, tone } = resolveDragLabelPresentation({
    actionLabel: props.action.label,
    actionTone: props.action.tone,
    actionEnabled: props.action.enabled,
    overrideLabel: props.overrideLabel,
  });
  const [surface, text] = TONE_CLASS_NAMES[tone];
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={`absolute top-3 ${props.side === "left" ? "left-3" : "right-3"} rounded-full px-4 py-2 ${surface}`}
      style={props.style}
    >
      <Text className={`font-t3-bold text-base ${text}`}>{label}</Text>
    </Animated.View>
  );
}
