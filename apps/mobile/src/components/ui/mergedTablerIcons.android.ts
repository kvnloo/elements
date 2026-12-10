import type { Icon } from "@tabler/icons-react-native/types";
import { createElement, type ReactElement } from "react";
import { Path, Svg } from "react-native-svg";

import { MERGED_TABLER_PATH_DATA } from "./mergedTablerIcons.android.data";

type TablerIconProps = Parameters<Icon>[0];

/*
 * Android RNSVG makes one native view per <Path>; N pure-stroke paths merge into one subpath-joined
 * <Path> with identical stroke pixels. Props mirror Tabler's createReactNativeComponent("outline").
 */

/** Merged path data for a mergeable Tabler icon, or undefined when the icon is not merged. */
export function mergedTablerIconPathData(icon: Icon): string | undefined {
  const name = (icon as { displayName?: string }).displayName;
  return name === undefined ? undefined : MERGED_TABLER_PATH_DATA[name];
}

export function renderMergedTablerIcon(d: string, props: TablerIconProps): ReactElement {
  // title is intentionally dropped: Tabler renders it as an unsupported <title> element.
  const {
    color = "currentColor",
    size = 24,
    strokeWidth = 2,
    children,
    title: _title,
    ...rest
  } = props;
  const customAttrs = { stroke: color, fill: "none", strokeWidth, ...rest };
  return createElement(
    Svg,
    {
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      width: size,
      height: size,
      ...customAttrs,
      ...rest,
    } as never,
    createElement(Path, {
      strokeLinecap: "round",
      strokeLinejoin: "round",
      ...customAttrs,
      d,
    } as never),
    children,
  );
}

/** Renders a Tabler icon, as one merged <Path> when it is mergeable, else via the upstream component. */
export function renderTablerIcon(icon: Icon, props: TablerIconProps): ReactElement {
  const d = mergedTablerIconPathData(icon);
  return d === undefined ? createElement(icon, props) : renderMergedTablerIcon(d, props);
}
