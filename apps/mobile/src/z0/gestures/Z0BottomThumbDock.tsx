/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import type { ReactNode } from "react";
import { View } from "react-native";

import { useZ0Handedness } from "./useZ0Handedness";

/**
 * Handedness-mirrored bottom thumb dock (`flexDirection: row` on right-handed phones,
 * `row-reverse` on left-handed phones so primary controls stay on the user's natural thumb edge).
 */
export function Z0BottomThumbDock(props: {
  readonly children: ReactNode;
  readonly gap?: number;
}) {
  const { layout } = useZ0Handedness();
  return (
    <View
      style={{
        flexDirection: layout.flexDirection,
        gap: props.gap ?? 12,
        minHeight: 52,
        alignItems: "center",
      }}
    >
      {props.children}
    </View>
  );
}
