// @effect-diagnostics nodeBuiltinImport:off - asserts the real component wires the shared style.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { THREADS_HANDLE_MIN_HEIGHT, threadsHandleStyle } from "./threadsHandleLayout";

describe("threads-handle A1 target size", () => {
  it("is at least 44dp tall and vertically centers the 40dp pill", () => {
    const style = threadsHandleStyle(20);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(THREADS_HANDLE_MIN_HEIGHT).toBeGreaterThanOrEqual(46);
    expect(style.justifyContent).toBe("center");
    expect(style.bottom).toBe(26);
  });

  it("survives floor-rounding to whole pixels at 420dpi (2.625x)", () => {
    expect(Math.floor(THREADS_HANDLE_MIN_HEIGHT * 2.625) / 2.625).toBeGreaterThanOrEqual(44);
  });

  it("CalmSparkCanvas renders threads-handle with the shared >=44dp style", () => {
    const source = NodeFS.readFileSync(NodePath.join(__dirname, "CalmSparkCanvas.tsx"), "utf8");
    const handle = source.slice(source.indexOf('testID="threads-handle"'));
    expect(handle.slice(0, 700)).toContain("style={threadsHandleStyle(props.bottomClearance)}");
    expect(source).toContain('from "./threadsHandleLayout"');
  });
});
