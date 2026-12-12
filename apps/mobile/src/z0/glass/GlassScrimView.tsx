import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { glassTextScrimStyle, type GlassTextScrimShape } from "./glassTextScrim";

/**
 * Local text scrim that exists only in glass mode. With glass off (`scrim` undefined) the
 * children render exactly as they would without it: no wrapper view, so the solid tree and
 * layout are unchanged. In glass mode the wrapper hugs its content (`alignSelf`), so it is a
 * compact plate, never a full-width slab.
 */
export function GlassScrim(props: {
  readonly scrim: string | undefined;
  readonly shape: GlassTextScrimShape;
  readonly align?: ViewStyle["alignSelf"];
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  if (props.scrim === undefined) return <>{props.children}</>;
  return (
    <View
      style={[
        glassTextScrimStyle(props.scrim, props.shape),
        { alignSelf: props.align ?? "flex-start" },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}
