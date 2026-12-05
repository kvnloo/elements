import { requireNativeView } from "expo";
import type { ComponentType } from "react";
import { StyleSheet, View } from "react-native";

import { isWindowGlassAvailable } from "./native-window-glass";
import type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";
import { DEFAULT_WINDOW_GLASS_INTENSITY } from "./windowGlass";

export type { Z0LiquidGlassViewProps } from "./Z0LiquidGlassView";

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
  readonly style?: Z0LiquidGlassViewProps["style"];
}

let cachedNativeView: ComponentType<NativeLiquidGlassViewProps> | null = null;

function getNativeGlassView(): ComponentType<NativeLiquidGlassViewProps> | null {
  if (!isWindowGlassAvailable) return null;
  if (!cachedNativeView) {
    cachedNativeView = requireNativeView<NativeLiquidGlassViewProps>(
      "T3WindowGlass",
      "Z0LiquidGlassView",
    );
  }
  return cachedNativeView;
}

export function Z0LiquidGlassView(props: Z0LiquidGlassViewProps) {
  if (props.preset === "off") return null;
  const NativeGlassView = getNativeGlassView();
  if (!NativeGlassView) return null;
  const nativePreset = props.preset === "frosted" ? "frost" : props.preset;
  return (
    <View pointerEvents={props.pointerEvents ?? "none"} style={props.style}>
      <NativeGlassView
        kind={props.kind}
        preset={nativePreset}
        material={props.material ?? "none"}
        intensity={props.intensity ?? DEFAULT_WINDOW_GLASS_INTENSITY}
        blurRadius={props.blurRadius ?? 24}
        cornerRadius={props.cornerRadius ?? 0}
        tintColor={props.tintColor ?? "#00000000"}
        accentColor={props.accentColor ?? "#d7b986"}
        reduceMotion={props.reduceMotion ?? false}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
