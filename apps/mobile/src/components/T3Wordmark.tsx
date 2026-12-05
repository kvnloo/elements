import { Z0_BRAND, Z0_WORDMARK } from "@t3tools/z0-brand";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = Z0_WORDMARK.aspectRatio;
  return (
    <Svg
      accessibilityLabel={Z0_BRAND.wordmarkPrefix}
      height={props.height}
      width={props.height * aspectRatio}
      viewBox={Z0_WORDMARK.viewBox}
    >
      <ThemedPath
        d={Z0_WORDMARK.path}
        fillRule={Z0_WORDMARK.fillRule}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
