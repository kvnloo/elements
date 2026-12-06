import type { StyleProp, ViewProps, ViewStyle } from "react-native";

import type { ElementalMaterial, WindowGlassMode } from "./windowGlass";

export interface Z0LiquidGlassViewProps {
  readonly kind: "backdrop" | "lens" | "preview";
  readonly preset: WindowGlassMode;
  readonly material?: ElementalMaterial;
  readonly appearance?: "light" | "dark";
  readonly intensity?: number;
  readonly blurRadius?: number;
  readonly cornerRadius?: number;
  readonly tintColor?: string;
  readonly accentColor?: string;
  readonly reduceMotion?: boolean;
  readonly captureBackdrop?: boolean;
  /** Android: user-picked wallpaper frame, GPU-blurred when the OS blocks live-wallpaper blur. */
  readonly photoUri?: string;
  readonly pointerEvents?: ViewProps["pointerEvents"];
  readonly style?: StyleProp<ViewStyle>;
}

/** Hardware-accelerated AGSL / RenderEffect Liquid Glass surface (Android-only). */
export function Z0LiquidGlassView(_props: Z0LiquidGlassViewProps): null {
  return null;
}
