import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));

import {
  mergedTablerIconPathData,
  renderMergedTablerIcon,
  renderTablerIcon,
} from "./mergedTablerIcons.android";
import { MERGED_TABLER_PATH_DATA } from "./mergedTablerIcons.android.data";

type IconProps = Record<string, unknown>;
type Element = ReactElement<IconProps & { children?: unknown }>;
type TablerForwardRef = { render: (props: IconProps, ref: null) => Element; displayName: string };

const dir = NodePath.dirname(new URL(import.meta.url).pathname);
const source = NodeFS.readFileSync(NodePath.join(dir, "AppSymbol.android.tsx"), "utf8");
const moduleNames = [
  ...source.matchAll(/^import Icon\w+ from "@tabler\/icons-react-native\/(\w+)";/gm),
].map((m) => m[1]!);

const nodeRequire = NodeModule.createRequire(import.meta.url);
let svgStubbed = false;

/* The upstream CJS build is loaded with react-native-svg stubbed to string element types (the real package is Flow/native-only). */
function loadTabler(moduleName: string): TablerForwardRef {
  const entry = nodeRequire.resolve(`@tabler/icons-react-native/${moduleName}`);
  if (!svgStubbed) {
    const svgPath = NodeModule.createRequire(entry).resolve("react-native-svg");
    nodeRequire.cache[svgPath] = {
      id: svgPath,
      filename: svgPath,
      loaded: true,
      exports: { Svg: "Svg", Path: "Path" },
    } as never;
    svgStubbed = true;
  }
  return (nodeRequire(entry) as { default: TablerForwardRef }).default;
}

function pathChildren(root: Element): Element[] {
  const out: Element[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (isValidElement(node) && (node as Element).type === "Path") out.push(node as Element);
  };
  visit(root.props.children);
  return out;
}

const PROP_SETS: IconProps[] = [
  {},
  { color: "#123456", size: 18, strokeWidth: 2, testID: "x", accessibilityLabel: "lbl" },
  { color: "rgba(10,20,30,0.5)", size: 40, style: { opacity: 0.5 } },
];

describe("mergedTablerIcons.android", () => {
  it("reads every AppSymbol.android Tabler import", () => {
    expect(moduleNames.length).toBeGreaterThan(100);
  });

  it("merges exactly the pure-stroke multi-path icons and nothing else", () => {
    for (const moduleName of moduleNames) {
      const upstream = loadTabler(moduleName);
      const base = upstream.render({}, null);
      const paths = pathChildren(base);
      const pure =
        paths.length > 1 &&
        base.props.fill === "none" &&
        paths.every(
          (p) =>
            Object.keys(p.props).every((k) =>
              ["d", "fill", "stroke", "strokeWidth", "strokeLinecap", "strokeLinejoin"].includes(k),
            ) &&
            p.props.fill === "none" &&
            typeof p.props.d === "string" &&
            p.props.d.startsWith("M"),
        );
      expect(
        mergedTablerIconPathData(upstream as never) !== undefined,
        `${moduleName} merge eligibility`,
      ).toBe(pure);
      if (!pure) {
        // Falls back to the upstream component untouched.
        expect(renderTablerIcon(upstream as never, {}).type).toBe(upstream);
      }
    }
  });

  it("renders one Path with identical path data, viewBox and stroke props", () => {
    let checked = 0;
    for (const moduleName of moduleNames) {
      const upstream = loadTabler(moduleName);
      const d = mergedTablerIconPathData(upstream as never);
      if (d === undefined) continue;
      expect(d).toBe(MERGED_TABLER_PATH_DATA[upstream.displayName]);
      for (const props of PROP_SETS) {
        const before = upstream.render(props, null);
        const after = renderTablerIcon(upstream as never, props) as Element;
        expect(after).toEqual(renderMergedTablerIcon(d, props) as Element);
        const beforePaths = pathChildren(before);
        const afterPaths = pathChildren(after);
        expect(afterPaths, `${moduleName} childPaths`).toHaveLength(1);
        expect(beforePaths.length).toBeGreaterThan(1);
        // Svg props (viewBox, size, stroke defaults, forwarded props) are identical.
        // (Merged icons take no ref; AppSymbol never passes one.)
        const { ref: _ref, children: _beforeChildren, ...beforeSvgProps } = before.props;
        const { children: _afterChildren, ...afterSvgProps } = after.props;
        expect(afterSvgProps, `${moduleName} svg props`).toEqual(beforeSvgProps);
        // Every upstream child path shares the same stroke props, which the merged path keeps.
        const { d: _d, ...strokeProps } = beforePaths[0]!.props;
        for (const p of beforePaths) {
          const { d: _pd, ...rest } = p.props;
          expect(rest).toEqual(strokeProps);
        }
        const { d: mergedD, ...mergedStroke } = afterPaths[0]!.props;
        expect(mergedStroke, `${moduleName} stroke props`).toEqual(strokeProps);
        expect(mergedD).toBe(beforePaths.map((p) => p.props.d).join(" "));
      }
      checked += 1;
    }
    expect(checked).toBe(Object.keys(MERGED_TABLER_PATH_DATA).length);
  });

  it("returns non-Tabler components untouched", () => {
    const Plain = () => null;
    expect(mergedTablerIconPathData(Plain as never)).toBeUndefined();
    expect(renderTablerIcon(Plain as never, {}).type).toBe(Plain);
  });
});
