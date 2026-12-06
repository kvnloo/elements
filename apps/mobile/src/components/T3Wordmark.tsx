import { Z0_BRAND, Z0_HEADER_WORDMARK, Z0_WORDMARK } from "@t3tools/z0-brand";
import type { ColorValue } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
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

/** Full `elements` lockup: letters take the theme color, the orbit dots keep the accent. */
export function T3HeaderWordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg
      accessibilityLabel={Z0_BRAND.name}
      height={props.height}
      width={props.height * Z0_HEADER_WORDMARK.aspectRatio}
      viewBox={Z0_HEADER_WORDMARK.viewBox}
    >
      <ThemedPath
        d={Z0_HEADER_WORDMARK.textPath}
        fillRule={Z0_HEADER_WORDMARK.fillRule}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
      {Z0_HEADER_WORDMARK.dots.map((dot) => (
        <Circle key={dot.cx} cx={dot.cx} cy={dot.cy} r={dot.r} fill="#D7B986" />
      ))}
    </Svg>
  );
}
