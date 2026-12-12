/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
} from "../../lib/mobileTheme";
import { z0Haptics } from "../gestures/z0Haptics";
import { GlassScrim } from "../glass/GlassScrimView";
import { glassTextScrimBackground } from "../glass/glassTextScrim";
import { colorWithAlphaHex } from "../glass/windowGlass";
import { Z0LiquidGlassView } from "../glass/Z0LiquidGlassView";
import { burstLayout, type BurstSlot } from "./burstLayout";
import { calmCanvasBackground, calmMutedColor } from "./calmSparkColors";
import { SPARK_GOLD_DARK, SPARK_GOLD_LIGHT } from "./sparksHelpers";
import { threadsHandleStyle } from "./threadsHandleLayout";
import type { ZerSparkCard, ZerSparkHero, ZerSparksFeed } from "./zerSparks";

const ORB_SIZE = 78;
const CARD_W = 128;
const CARD_H = 164;
const OPEN_SPRING = { damping: 13, stiffness: 190, mass: 0.85 } as const;
const CLOSE_SPRING = { damping: 20, stiffness: 260, mass: 0.8 } as const;

export interface CalmSparkCanvasProps {
  readonly feed: ZerSparksFeed;
  readonly settled: boolean;
  /** Space the shell composer / dock occupies at the bottom. */
  readonly bottomClearance: number;
  readonly threadCount: number;
  readonly onRevealThreads: () => void;
  readonly onExpand: (hero: ZerSparkHero, cards: ReadonlyArray<ZerSparkCard>) => void;
  readonly onChooseCard: (
    card: ZerSparkCard,
    position: number,
    cards: ReadonlyArray<ZerSparkCard>,
  ) => void;
  readonly onDismissCard: (card: ZerSparkCard, position: number) => void;
}

function accentOf(value: string | null, fallback: string): string {
  return value ?? fallback;
}

/**
 * Calm empty-first opening: a quiet canvas, one floating spark, threads one gesture away.
 * Tapping the spark springs a fanned collage of idea cards out of it.
 */
export function CalmSparkCanvas(props: CalmSparkCanvasProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotionEnabled();
  const appActive = useAppActive();
  const {
    themeVariables: theme,
    themeAppearance,
    windowGlass,
    windowGlassMaterial,
    windowGlassIntensity,
    windowGlassAvailable,
    glassTextScrim,
  } = useAppearancePreferences();
  const dark = themeAppearance === "dark";
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<ReadonlyArray<string>>([]);

  const screenBg = flattenThemeColor(theme["--color-screen"], dark ? "#0c0c0a" : "#ffffff");
  const foreground = themeColorWithContrast(theme["--color-foreground"], screenBg, 4.5);
  const muted = calmMutedColor(theme, screenBg);
  const gold = dark ? SPARK_GOLD_DARK : SPARK_GOLD_LIGHT;
  const cardBg = flattenThemeColor(theme["--color-card-alt"], dark ? "#161618" : "#f7f7f8");

  const { feed } = props;
  const cards = feed.cards.filter((card) => !dismissed.includes(card.id));
  const hero = feed.state === "ready" && cards.length > 0 ? feed.hero : null;
  const slots = burstLayout({ count: cards.length, width, cardWidth: CARD_W, cardHeight: CARD_H });

  const scrim = useSharedValue(0);
  const orbBob = useSharedValue(0);
  const orbPress = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- idle float for the spark; stops under reduce-motion
  useEffect(() => {
    if (reduceMotion || !appActive || hero === null) {
      cancelAnimation(orbBob);
      orbBob.set(0);
      return;
    }
    orbBob.set(
      withRepeat(
        withSequence(
          withTiming(-6, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
          withTiming(0, { duration: 1900, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
      ),
    );
    return () => cancelAnimation(orbBob);
  }, [appActive, hero, orbBob, reduceMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a feed that goes away closes any open burst
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- a feed that goes away must close the open burst
    if (hero === null) setOpen(false);
  }, [hero]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the backdrop scrim from the burst state
  useEffect(() => {
    scrim.set(withTiming(open ? 1 : 0, { duration: reduceMotion ? 80 : 220 }));
  }, [open, reduceMotion, scrim]);

  const orbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: open ? 0 : orbBob.get() },
      { scale: orbPress.get() * (1 - scrim.get() * 0.14) },
      { rotate: `${scrim.get() * 45}deg` },
    ],
  }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.get() }));
  const hookStyle = useAnimatedStyle(() => ({ opacity: 1 - scrim.get() }));

  const toggle = () => {
    if (hero === null) return;
    z0Haptics.land(reduceMotion);
    const next = !open;
    setOpen(next);
    if (next) props.onExpand(hero, cards);
  };

  // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
  const reveal = Gesture.Pan()
    .enabled(!open)
    .activeOffsetY([-14, 14])
    .failOffsetX([-40, 40])
    .onEnd((event) => {
      if (event.translationY < -56 || event.velocityY < -520) runOnJS(props.onRevealThreads)();
    });

  const orbCenterFromTop = 0.52;
  const glassOn = windowGlassAvailable && windowGlass !== "off";

  return (
    <GestureDetector gesture={reveal}>
      <View
        testID="calm-canvas"
        collapsable={false}
        style={{ flex: 1, backgroundColor: calmCanvasBackground(glassOn, screenBg) }}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: dark ? "rgba(0,0,0,0.42)" : "rgba(20,20,24,0.14)",
            },
            scrimStyle,
          ]}
        />
        {open ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close ideas"
            onPress={() => {
              z0Haptics.tick(reduceMotion);
              setOpen(false);
            }}
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          />
        ) : null}

        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: insets.top + 22,
            left: 0,
            right: 0,
            alignItems: "center",
          }}
        >
          <GlassScrim scrim={glassTextScrim} shape="pill" align="center">
            <Text style={{ fontSize: 13, letterSpacing: 2.4, color: muted }}>elements</Text>
          </GlassScrim>
        </View>

        {/* Spark + burst anchor */}
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: `${orbCenterFromTop * 100}%`,
            height: 0,
            alignItems: "center",
          }}
        >
          {hero !== null
            ? cards.map((card, index) => (
                <BurstCard
                  key={card.id}
                  card={card}
                  slot={slots[index]!}
                  open={open}
                  reduceMotion={reduceMotion}
                  dark={dark}
                  gold={gold}
                  cardBg={cardBg}
                  foreground={foreground}
                  glass={glassOn}
                  glassPreset={windowGlass}
                  glassMaterial={windowGlassMaterial}
                  glassIntensity={windowGlassIntensity}
                  onPress={() => props.onChooseCard(card, index, cards)}
                  onLongPress={() => {
                    z0Haptics.release(reduceMotion);
                    setDismissed((prev) => [...prev, card.id]);
                    props.onDismissCard(card, index);
                  }}
                />
              ))
            : null}

          {hero !== null ? (
            <Animated.View
              style={[{ position: "absolute", top: -ORB_SIZE / 2, zIndex: 20 }, orbStyle]}
            >
              <Pressable
                testID="spark-orb"
                accessibilityRole="button"
                accessibilityLabel={open ? "Close ideas" : `Open ideas: ${hero.hook}`}
                accessibilityState={{ expanded: open }}
                onPress={toggle}
                onPressIn={() => orbPress.set(withSpring(0.92, CLOSE_SPRING))}
                onPressOut={() =>
                  orbPress.set(withSpring(1, { ...OPEN_SPRING, reduceMotion: ReduceMotion.System }))
                }
                hitSlop={14}
              >
                <SparkOrb
                  hero={hero}
                  dark={dark}
                  gold={gold}
                  cardBg={cardBg}
                  foreground={foreground}
                  glass={glassOn}
                  glassPreset={windowGlass}
                  glassMaterial={windowGlassMaterial}
                  glassIntensity={windowGlassIntensity}
                  reduceMotion={reduceMotion}
                />
              </Pressable>
            </Animated.View>
          ) : null}

          {hero !== null && hero.hook ? (
            <Animated.View
              pointerEvents="none"
              style={[
                { position: "absolute", top: ORB_SIZE / 2 + 18, maxWidth: width - 96 },
                hookStyle,
              ]}
            >
              <GlassScrim scrim={glassTextScrim} shape="pill" align="center">
                <Text numberOfLines={1} style={{ fontSize: 14, color: muted, textAlign: "center" }}>
                  {hero.hook}
                </Text>
              </GlassScrim>
            </Animated.View>
          ) : null}

          {hero === null && props.settled && feed.state === "unconnected" ? (
            <View
              testID="spark-nudge"
              pointerEvents="none"
              style={{
                position: "absolute",
                top: -22,
                paddingHorizontal: 44,
                alignItems: "center",
              }}
            >
              <GlassScrim scrim={glassTextScrim} shape="card" align="center">
                <Text style={{ fontSize: 14, color: muted, textAlign: "center", lineHeight: 20 }}>
                  {feed.setupHint ?? "Connect your history and ideas will float up here."}
                </Text>
              </GlassScrim>
            </View>
          ) : null}
        </View>

        {/* Threads are one gesture away: swipe up or tap. */}
        <Pressable
          testID="threads-handle"
          accessibilityRole="button"
          accessibilityLabel={`Show threads, ${props.threadCount}`}
          onPress={() => {
            z0Haptics.tick(reduceMotion);
            props.onRevealThreads();
          }}
          hitSlop={12}
          style={threadsHandleStyle(props.bottomClearance)}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 40,
              paddingHorizontal: 16,
              borderRadius: 20,
              backgroundColor: glassTextScrimBackground(
                glassTextScrim,
                themeColorWithAlpha(foreground, dark ? 0.08 : 0.06),
              ),
            }}
          >
            <SymbolView name="chevron.up" size={12} tintColor={muted} type="monochrome" />
            <Text style={{ fontSize: 13, color: muted }}>
              {props.threadCount > 0 ? `Threads · ${props.threadCount}` : "Threads"}
            </Text>
          </View>
        </Pressable>
      </View>
    </GestureDetector>
  );
}

interface GlassProps {
  readonly dark: boolean;
  readonly gold: string;
  readonly cardBg: string;
  readonly foreground: string;
  readonly glass: boolean;
  readonly glassPreset: React.ComponentProps<typeof Z0LiquidGlassView>["preset"];
  readonly glassMaterial: React.ComponentProps<typeof Z0LiquidGlassView>["material"];
  readonly glassIntensity: number;
  readonly reduceMotion: boolean;
}

function SparkOrb({ hero, ...g }: GlassProps & { readonly hero: ZerSparkHero }) {
  const color = accentOf(hero.accent, g.gold);
  return (
    <View
      style={{
        width: ORB_SIZE,
        height: ORB_SIZE,
        borderRadius: ORB_SIZE / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colorWithAlphaHex(color, g.dark ? 0.22 : 0.16),
        borderWidth: 1.5,
        borderColor: colorWithAlphaHex(color, g.dark ? 0.7 : 0.55),
        shadowColor: color,
        shadowOpacity: g.dark ? 0.55 : 0.3,
        shadowRadius: 22,
        shadowOffset: { width: 0, height: 6 },
        elevation: 10,
        overflow: "hidden",
      }}
    >
      {g.glass ? (
        <Z0LiquidGlassView
          kind="lens"
          preset={g.glassPreset}
          material={g.glassMaterial}
          intensity={g.glassIntensity}
          blurRadius={22}
          cornerRadius={ORB_SIZE / 2}
          tintColor={colorWithAlphaHex(g.cardBg, 0.35)}
          accentColor={color}
          reduceMotion={g.reduceMotion}
          captureBackdrop={false}
          pointerEvents="none"
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
      ) : null}
      {hero.thumbnailUrl ? (
        <Image
          source={{ uri: hero.thumbnailUrl }}
          contentFit="cover"
          style={{ width: ORB_SIZE - 14, height: ORB_SIZE - 14, borderRadius: (ORB_SIZE - 14) / 2 }}
        />
      ) : (
        <Text style={{ fontSize: 32 }}>{hero.glyph ?? "✦"}</Text>
      )}
    </View>
  );
}

function BurstCard({
  card,
  slot,
  open,
  onPress,
  onLongPress,
  ...g
}: GlassProps & {
  readonly card: ZerSparkCard;
  readonly slot: BurstSlot;
  readonly open: boolean;
  readonly onPress: () => void;
  readonly onLongPress: () => void;
}) {
  const progress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs each card out of (or back into) the spark with a stagger
  useEffect(() => {
    if (g.reduceMotion) {
      progress.set(withTiming(open ? 1 : 0, { duration: 120 }));
      return;
    }
    progress.set(
      open
        ? withDelay(slot.delayMs, withSpring(1, OPEN_SPRING))
        : withDelay(Math.max(0, 140 - slot.delayMs), withSpring(0, CLOSE_SPRING)),
    );
  }, [g.reduceMotion, open, progress, slot.delayMs]);

  const style = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      opacity: Math.min(1, p * 3),
      transform: [
        { translateX: slot.dx * p },
        { translateY: slot.dy * p },
        { rotate: `${slot.rotateDeg * p}deg` },
        { scale: 0.18 + (slot.scale - 0.18) * p },
      ],
    };
  });

  const color = accentOf(card.accent, g.gold);
  return (
    <Animated.View
      pointerEvents={open ? "auto" : "none"}
      style={[
        {
          position: "absolute",
          top: -CARD_H / 2,
          width: CARD_W,
          height: CARD_H,
          zIndex: 10,
        },
        style,
      ]}
    >
      <Pressable
        testID={`spark-card-${card.id}`}
        accessibilityRole="button"
        accessibilityLabel={`${card.title}. Tap to start, hold to hide.`}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={420}
        style={{
          flex: 1,
          borderRadius: 22,
          overflow: "hidden",
          backgroundColor: colorWithAlphaHex(color, g.dark ? 0.32 : 0.22),
          borderWidth: 1,
          borderColor: g.dark ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.85)",
          shadowColor: "#000",
          shadowOpacity: g.dark ? 0.5 : 0.22,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 8 },
          elevation: 8,
        }}
      >
        {card.thumbnailUrl ? (
          <Image
            source={{ uri: card.thumbnailUrl }}
            contentFit="cover"
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          />
        ) : (
          <View
            style={{ flex: 1, alignItems: "center", justifyContent: "flex-start", paddingTop: 26 }}
          >
            <Text style={{ fontSize: 44 }}>{card.glyph ?? "✦"}</Text>
          </View>
        )}
        <View
          style={{
            position: "absolute",
            left: 6,
            right: 6,
            bottom: 6,
            minHeight: 46,
            borderRadius: 16,
            overflow: "hidden",
            justifyContent: "center",
            paddingHorizontal: 9,
            paddingVertical: 6,
            backgroundColor: g.dark ? "rgba(16,16,18,0.62)" : "rgba(255,255,255,0.7)",
          }}
        >
          {g.glass ? (
            <Z0LiquidGlassView
              kind="lens"
              preset={g.glassPreset}
              material={g.glassMaterial}
              intensity={g.glassIntensity}
              blurRadius={18}
              cornerRadius={16}
              tintColor={colorWithAlphaHex(g.cardBg, 0.4)}
              accentColor={color}
              reduceMotion={g.reduceMotion}
              captureBackdrop={false}
              pointerEvents="none"
              style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
            />
          ) : null}
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={{ fontSize: 12.5, lineHeight: 16, fontWeight: "600", color: g.foreground }}
          >
            {card.title}
          </Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}
