import { describe, expect, it } from "vite-plus/test";

import { threadRowDescription } from "./thread-row-description";

describe("threadRowDescription", () => {
  it("flattens markdown and whitespace to one line", () => {
    expect(
      threadRowDescription({
        latestMessageText: "Fixed **the** bug\n\n```ts\nconst a = 1\n```\nSee [docs](http://x)",
        branch: "main",
      }),
    ).toBe("Fixed the bug See docs");
  });

  it("falls back to the branch, then null", () => {
    expect(threadRowDescription({ latestMessageText: "  ", branch: "feat/x" })).toBe("feat/x");
    expect(threadRowDescription({ latestMessageText: null, branch: null })).toBeNull();
  });

  it("caps length", () => {
    expect(threadRowDescription({ latestMessageText: "a".repeat(500), branch: null })?.length).toBe(
      200,
    );
  });
});
