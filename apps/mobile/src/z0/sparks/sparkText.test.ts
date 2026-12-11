import { describe, expect, it } from "vite-plus/test";

import { sanitizeSparkText } from "./sparkText";

describe("sanitizeSparkText", () => {
  it("strips bold and bullet markers (audit P0-2 sample)", () => {
    expect(sanitizeSparkText("Summary\n- **bus.py & state_cli.py**: Adds retry")).toBe(
      "Summary bus.py & state_cli.py: Adds retry",
    );
  });
  it("drops raw JSX tags, including truncated ones", () => {
    expect(sanitizeSparkText("Draft. Offline A2 prep. Root <ReducedMotionConfig mo")).toBe(
      "Draft. Offline A2 prep. Root",
    );
    expect(sanitizeSparkText("Wrap <View style={{a:1}}>child</View> now")).toBe("Wrap child now");
  });
  it("removes inline code ticks, headings, links and fences", () => {
    expect(sanitizeSparkText("## Title\nUse `foo()` and [docs](https://x.y)")).toBe(
      "Title Use foo() and docs",
    );
    expect(sanitizeSparkText("Before\n```ts\nconst a = 1;\n```\nAfter")).toBe("Before After");
  });
  it("handles italics without eating snake_case or arithmetic", () => {
    expect(sanitizeSparkText("an *emphasized* word and state_cli_py")).toBe(
      "an emphasized word and state_cli_py",
    );
    expect(sanitizeSparkText("2 * 3 * 4")).toBe("2 * 3 * 4");
  });
  it("strips a JSX tag split across lines", () => {
    expect(sanitizeSparkText('Root <ReducedMotionConfig\n  reducedMotion="user">\nthen done')).toBe(
      "Root then done",
    );
  });
  it("handles arrow functions inside tag attributes", () => {
    expect(sanitizeSparkText("Use <Pressable onPress={() => go()}>tap</Pressable> ok")).toBe(
      "Use tap ok",
    );
  });
  it("leaves comparisons in prose alone", () => {
    expect(sanitizeSparkText("loop while i<n and a < b")).toBe("loop while i<n and a < b");
  });
  it("does not eat prose after a bare less-than", () => {
    expect(sanitizeSparkText("loop while i<n and done")).toBe("loop while i<n and done");
    expect(sanitizeSparkText("until i<N")).toBe("until i<N");
    expect(sanitizeSparkText("when x<y and y>z")).toBe("when x<y and y>z");
    expect(sanitizeSparkText("returns Promise<void> now")).toBe("returns Promise<void> now");
    expect(sanitizeSparkText("<b>bold</b> text")).toBe("bold text");
    expect(sanitizeSparkText('Root <ReducedMotionConfig reducedMotion="user"')).toBe("Root");
  });
  it("returns empty for nullish", () => {
    expect(sanitizeSparkText(null)).toBe("");
    expect(sanitizeSparkText(undefined)).toBe("");
  });
});
