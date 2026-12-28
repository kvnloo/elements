import * as Haptics from "expo-haptics";
import { useLayoutEffect, useState, type ReactNode } from "react";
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

const TIMING = { duration: 180, reduceMotion: ReduceMotion.System } as const;
/** How much of the card's width a slow drag must cover, so a stray touch decides nothing. */
const COMMIT_FRACTION = 0.35;
const FLICK_VELOCITY = 900;
const FLICK_FRACTION = 0.15;

export interface SwipeAction {
  /** Shown on the card while it is dragged, before anything is decided. */
  readonly label: string;
  readonly tone: "good" | "bad" | "neutral";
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
    readonly action: "left" | "right" | (() => void);
  }>;
}) {
  const { left, right } = props;
  // From the moment a side is chosen, so nothing on the card changes while it leaves.
  const [sending, setSending] = useState(false);
  const locked = sending || props.busy === true;
  const translation = useSharedValue(0);
  const width = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the Reanimated swipe on unmount
  useLayoutEffect(() => () => cancelAnimation(translation), [translation]);

  const begin = () => {
    Keyboard.dismiss();
    setSending(true);
  };
  const finish = async (side: "left" | "right") => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const gone = await (side === "right" ? right : left).run();
    if (gone) return;
    setSending(false);
    translation.set(withTiming(0, TIMING));
  };
  const leave = (side: "left" | "right") => {
    begin();
    translation.set(
      withTiming((side === "right" ? 1 : -1) * (width.get() + 24), TIMING, (finished) => {
        if (finished) runOnJS(finish)(side);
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
      const enabled = event.translationX > 0 ? rightEnabled : leftEnabled;
      translation.set(enabled ? event.translationX : event.translationX / 4);
    },
    onDeactivate: (event) => {
      const distance = Math.abs(event.translationX);
      const side = event.translationX > 0 ? "right" : "left";
      const flicked =
        distance > width.value * FLICK_FRACTION &&
        Math.abs(event.velocityX) > FLICK_VELOCITY &&
        event.translationX * event.velocityX > 0;
      if (
        !event.canceled &&
        (side === "right" ? rightEnabled : leftEnabled) &&
        (distance > width.value * COMMIT_FRACTION || flicked)
      ) {
        runOnJS(begin)();
        translation.set(
          withTiming((side === "right" ? 1 : -1) * (width.value + 24), TIMING, (finished) => {
            if (finished) runOnJS(finish)(side);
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
            <DragLabel action={right} side="left" style={rightStyle} />
            <DragLabel action={left} side="right" style={leftStyle} />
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
              onPress={() => (typeof action === "string" ? leave(action) : action())}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

function DragLabel(props: {
  readonly action: SwipeAction;
  readonly side: "left" | "right";
  readonly style: ReturnType<typeof useAnimatedStyle>;
}) {
  const [surface, text] = TONE_CLASS_NAMES[props.action.enabled ? props.action.tone : "neutral"];
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={`absolute top-3 ${props.side === "left" ? "left-3" : "right-3"} rounded-full px-4 py-2 ${surface}`}
      style={props.style}
    >
      <Text className={`font-t3-bold text-base ${text}`}>{props.action.label}</Text>
    </Animated.View>
  );
}
