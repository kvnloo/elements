import { BlurView } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable } from "expo-glass-effect";
import { Image } from "expo-image";
import { useId, useSyncExternalStore } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";
import Svg, { Defs, LinearGradient, Line, RadialGradient, Rect, Stop } from "react-native-svg";

import { mixHex, paletteAppearance } from "./desktopColors";
import { readBackdropPhotoUri, subscribeBackdropPhotoUri } from "./native-window-glass";
import type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";
import {
  colorWithAlphaHex,
  DEFAULT_WINDOW_GLASS_INTENSITY,
  type ElementalMaterial,
  type WindowGlassMode,
} from "./windowGlass";

export type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";

const BASE_BLUR_INTENSITY: Record<Exclude<WindowGlassMode, "off">, number> = {
  clear: 18,
  frosted: 58,
  milk: 88,
  smoke: 46,
  prism: 36,
};

function resolveEffectiveBlur(preset: Exclude<WindowGlassMode, "off">, intensity: number): number {
  const base = BASE_BLUR_INTENSITY[preset];
  const scale = 0.45 + Math.min(1, Math.max(0.15, intensity)) * 0.85;
  return Math.round(Math.min(100, Math.max(4, base * scale)));
}

function normalizeHex6(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const normalized = colorWithAlphaHex(raw, 1).trim();
  const match = /^#([\da-f]{6})/iu.exec(normalized);
  return match?.[1] ? `#${match[1].toLowerCase()}` : fallback;
}

function ElementalMaterialOverlay(props: {
  readonly material: ElementalMaterial;
  readonly accentColor: string;
  readonly surfaceColor: string;
  readonly foregroundColor: string;
  readonly intensity: number;
  readonly prism: boolean;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const sheenId = `${idPrefix}-sheen`;
  const prismId = `${idPrefix}-prism`;
  const strength = Math.min(1, Math.max(0.2, props.intensity));

  if (props.material === "none" && !props.prism) return null;

  const waterStopA = colorWithAlphaHex(props.accentColor, 0.16 * strength);
  const waterStopB = colorWithAlphaHex(props.foregroundColor, 0.08 * strength);
  const quartzHighlight = colorWithAlphaHex(props.foregroundColor, 0.15 * strength);
  const slateVein = colorWithAlphaHex(props.accentColor, 0.12 * strength);
  const basaltVeil = colorWithAlphaHex(props.surfaceColor, 0.24 * strength);
  const limestoneWarm = colorWithAlphaHex(props.accentColor, 0.14 * strength);

  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id={sheenId} x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop
            offset="0%"
            stopColor={props.material === "basalt" ? basaltVeil : quartzHighlight}
            stopOpacity={1}
          />
          <Stop offset="50%" stopColor={waterStopB} stopOpacity={0.35} />
          <Stop offset="100%" stopColor={slateVein} stopOpacity={0.9} />
        </LinearGradient>
        <LinearGradient id={prismId} x1="0%" y1="15%" x2="100%" y2="85%">
          <Stop offset="0%" stopColor={waterStopA} stopOpacity={0.85} />
          <Stop offset="55%" stopColor={quartzHighlight} stopOpacity={0.45} />
          <Stop offset="100%" stopColor={limestoneWarm} stopOpacity={0.8} />
        </LinearGradient>
      </Defs>

      {props.material === "water" ? (
        <>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${sheenId})`} />
          <Line x1="0" y1="28" x2="100" y2="22" stroke={waterStopA} strokeWidth="0.6" />
          <Line x1="0" y1="64" x2="100" y2="70" stroke={waterStopB} strokeWidth="0.5" />
        </>
      ) : null}

      {props.material === "quartz" ? (
        <>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${sheenId})`} />
          <Line x1="12" y1="0" x2="88" y2="100" stroke={quartzHighlight} strokeWidth="0.7" />
          <Line x1="82" y1="0" x2="24" y2="100" stroke={waterStopA} strokeWidth="0.45" />
        </>
      ) : null}

      {props.material === "slate" ? (
        <>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${sheenId})`} />
          <Line x1="0" y1="36" x2="100" y2="41" stroke={slateVein} strokeWidth="0.8" />
          <Line x1="0" y1="74" x2="100" y2="71" stroke={quartzHighlight} strokeWidth="0.4" />
        </>
      ) : null}

      {props.material === "basalt" ? (
        <>
          <Rect x="0" y="0" width="100" height="100" fill={basaltVeil} />
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${sheenId})`} />
        </>
      ) : null}

      {props.material === "limestone" ? (
        <>
          <Rect x="0" y="0" width="100" height="100" fill={`url(#${sheenId})`} />
          <Line x1="0" y1="48" x2="100" y2="52" stroke={limestoneWarm} strokeWidth="0.65" />
        </>
      ) : null}

      {props.prism ? (
        <Rect x="0" y="0" width="100" height="100" fill={`url(#${prismId})`} />
      ) : null}
    </Svg>
  );
}

/** Hardware-accelerated iOS Liquid Glass (`GlassView` / `BlurView`) + ElementalUI surface. */
export function Z0LiquidGlassView(props: Z0LiquidGlassViewProps) {
  const colorScheme = useColorScheme();
  const idPrefix = useId().replaceAll(":", "");
  const backdropPhotoUri = useSyncExternalStore(
    subscribeBackdropPhotoUri,
    readBackdropPhotoUri,
    readBackdropPhotoUri,
  );

  if (props.preset === "off") return null;

  const intensity = props.intensity ?? DEFAULT_WINDOW_GLASS_INTENSITY;
  const material = props.material ?? "none";
  const fallbackSurface = colorScheme === "light" ? "#eef2f6" : "#141920";
  const screenColor = normalizeHex6(props.tintColor, fallbackSurface);
  const themeAppearance: "light" | "dark" =
    props.appearance ??
    (props.tintColor
      ? paletteAppearance({ surface: screenColor })
      : colorScheme === "light"
        ? "light"
        : "dark");
  const accentColor = normalizeHex6(props.accentColor, "#d7b986");
  const secondaryColor = mixHex(screenColor, accentColor, 0.35);
  const foregroundColor = themeAppearance === "dark" ? "#e8ecf2" : "#1d2430";
  const tintBase = props.tintColor ?? screenColor;
  const cornerRadius = props.cornerRadius ?? 0;
  const blurIntensity = resolveEffectiveBlur(props.preset, intensity);
  const useNativeGlass = props.kind === "lens" && isGlassEffectAPIAvailable();

  const veilAlpha =
    props.preset === "smoke"
      ? 0.42 * intensity
      : props.preset === "milk"
        ? 0.28 * intensity
        : props.preset === "clear"
          ? 0.14 * intensity
          : 0.22 * intensity;

  const glowPrimaryId = `${idPrefix}-glow-a`;
  const glowSecondaryId = `${idPrefix}-glow-b`;

  return (
    <View
      pointerEvents={props.pointerEvents ?? "none"}
      style={[
        props.style,
        cornerRadius > 0 ? { borderRadius: cornerRadius, overflow: "hidden" } : undefined,
      ]}
    >
      {props.kind === "backdrop" ? (
        backdropPhotoUri ? (
          <Image
            source={{ uri: backdropPhotoUri }}
            contentFit="cover"
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <Svg pointerEvents="none" style={StyleSheet.absoluteFill} viewBox="0 0 100 100">
            <Defs>
              <RadialGradient id={glowPrimaryId} cx="20%" cy="18%" r="72%">
                <Stop
                  offset="0%"
                  stopColor={colorWithAlphaHex(accentColor, 0.34)}
                  stopOpacity={1}
                />
                <Stop offset="100%" stopColor={colorWithAlphaHex(screenColor, 0)} stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id={glowSecondaryId} cx="82%" cy="84%" r="74%">
                <Stop
                  offset="0%"
                  stopColor={colorWithAlphaHex(secondaryColor, 0.28)}
                  stopOpacity={1}
                />
                <Stop offset="100%" stopColor={colorWithAlphaHex(screenColor, 0)} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x="0" y="0" width="100" height="100" fill={`url(#${glowPrimaryId})`} />
            <Rect x="0" y="0" width="100" height="100" fill={`url(#${glowSecondaryId})`} />
          </Svg>
        )
      ) : null}

      {useNativeGlass ? (
        <GlassView
          glassEffectStyle={props.preset === "clear" ? "clear" : "regular"}
          tintColor={colorWithAlphaHex(tintBase, Math.min(0.68, veilAlpha + 0.12))}
          colorScheme={themeAppearance}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <BlurView
          intensity={blurIntensity}
          tint={themeAppearance === "dark" ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      )}

      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: colorWithAlphaHex(tintBase, veilAlpha) },
        ]}
      />

      <ElementalMaterialOverlay
        material={material}
        accentColor={accentColor}
        surfaceColor={screenColor}
        foregroundColor={foregroundColor}
        intensity={intensity}
        prism={props.preset === "prism"}
      />

      {props.kind === "lens" ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: cornerRadius,
              borderWidth: 1,
              borderColor: colorWithAlphaHex(accentColor, props.preset === "prism" ? 0.42 : 0.22),
            },
          ]}
        />
      ) : null}
    </View>
  );
}
