import { requireNativeView } from "expo";
import { StyleSheet, View } from "react-native";

import { isWindowGlassAvailable } from "./native-window-glass";
import type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";
import { colorWithAlphaHex, DEFAULT_WINDOW_GLASS_INTENSITY } from "./windowGlass";

export type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";

function normalizeNativeHexColor(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (/^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(trimmed)) return trimmed;
  const rgbaMatch = /^rgba?\(\s*[\d.]+[,\s]+[\d.]+[,\s]+[\d.]+(?:[,/\s]+([\d.]+))?\s*\)$/iu.exec(
    trimmed,
  );
  const alpha = rgbaMatch?.[1] !== undefined ? Number(rgbaMatch[1]) : 1;
  return colorWithAlphaHex(trimmed, Number.isFinite(alpha) ? alpha : 1);
}

interface NativeLiquidGlassViewProps {
  readonly kind: string;
  readonly preset: string;
  readonly material: string;
  readonly intensity: number;
  readonly blurRadius: number;
  readonly cornerRadius: number;
  readonly tintColor: string;
  readonly accentColor: string;
  readonly reduceMotion: boolean;
  readonly captureBackdrop: boolean;
  readonly photoUri?: string;
  readonly style?: Z0LiquidGlassViewProps["style"];
}

const NativeGlassView = isWindowGlassAvailable
  ? requireNativeView<NativeLiquidGlassViewProps>("T3WindowGlass", "Z0LiquidGlassView")
  : null;

export function Z0LiquidGlassView(props: Z0LiquidGlassViewProps) {
  if (props.preset === "off" || !NativeGlassView) return null;
  const nativePreset = props.preset === "frosted" ? "frost" : props.preset;
  const tintColor = normalizeNativeHexColor(props.tintColor, "#00000000");
  const accentColor = normalizeNativeHexColor(props.accentColor, "#d7b986ff");
  return (
    <View pointerEvents={props.pointerEvents ?? "none"} style={props.style}>
      <NativeGlassView
        kind={props.kind}
        preset={nativePreset}
        material={props.material ?? "none"}
        intensity={props.intensity ?? DEFAULT_WINDOW_GLASS_INTENSITY}
        blurRadius={props.blurRadius ?? 24}
        cornerRadius={props.cornerRadius ?? 0}
        tintColor={tintColor}
        accentColor={accentColor}
        reduceMotion={props.reduceMotion ?? false}
        captureBackdrop={props.captureBackdrop ?? true}
        photoUri={props.photoUri}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
