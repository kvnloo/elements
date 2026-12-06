import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const source = readFileSync(
  resolve(
    __dirname,
    "../../../modules/z0-ink/android/src/main/java/expo/modules/z0ink/Z0InkView.kt",
  ),
  "utf8",
);

describe("Z0InkView.kt touch routing", () => {
  it("opts out of RN touch targeting so finger taps reach views beneath it", () => {
    expect(source).toContain("ReactPointerEventsView");
    expect(source).toMatch(/override val pointerEvents: PointerEvents = PointerEvents\.NONE/);
  });

  it("only intercepts stylus or in-progress strokes", () => {
    expect(source).toMatch(/override fun onInterceptTouchEvent/);
    expect(source).toContain("TOOL_TYPE_STYLUS || active != null");
  });
});
