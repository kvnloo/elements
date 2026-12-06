import { requireNativeView } from "expo";
import type { ComponentType } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

interface InkStroke {
  readonly brush: "pen" | "highlighter";
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

export interface Z0InkViewProps extends ViewProps {
  readonly onStroke?: (event: NativeSyntheticEvent<InkStroke>) => void;
}

/** Stylus ink surface (androidx.ink on Android, PencilKit-less CAShapeLayer on iOS). Window-space dp points. */
export const Z0InkView: ComponentType<Z0InkViewProps> = requireNativeView<Z0InkViewProps>("Z0Ink");
