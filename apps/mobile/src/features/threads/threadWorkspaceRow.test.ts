import { describe, expect, it } from "@effect/vitest";

import { WORKSPACE_ROW_MIN_HEIGHT_DP, workspaceRowClassName } from "./threadWorkspaceRow";

describe("workspaceRowClassName", () => {
  it("floors every row (incl. the one-line No project row) at 44dp, selected or not", () => {
    expect(WORKSPACE_ROW_MIN_HEIGHT_DP).toBeGreaterThanOrEqual(44);
    for (const selected of [true, false]) {
      expect(workspaceRowClassName(selected)).toContain("min-h-[44px]");
    }
  });

  it("uses theme tokens only, so light and dark share one height", () => {
    const hardcoded = /\b(dark:|#[0-9a-f]{3,6}|bg-white|bg-black)/i;
    for (const selected of [true, false]) {
      expect(workspaceRowClassName(selected)).not.toMatch(hardcoded);
    }
  });

  it("keeps the selected/unselected border treatment", () => {
    expect(workspaceRowClassName(true)).toContain("border-primary");
    expect(workspaceRowClassName(false)).toContain("border-subtle-strong");
  });
});
