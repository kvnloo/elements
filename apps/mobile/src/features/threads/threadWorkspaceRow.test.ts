import { describe, expect, it } from "@effect/vitest";

import {
  WORKSPACE_ROW_MIN_HEIGHT_DP,
  projectRowPath,
  workspaceRowClassName,
} from "./threadWorkspaceRow";

describe("projectRowPath (R37 P2 duplicate path)", () => {
  const root = "/Volumes/Ephemeral/wt/t3code";

  it("hides the path on the row that is the current folder", () => {
    expect(projectRowPath(root, root)).toBeNull();
    expect(projectRowPath(root, `${root}/`)).toBeNull();
  });

  it("keeps the path on other projects and when there is no current folder", () => {
    expect(projectRowPath("/Volumes/Ephemeral/wt/other", root)).toBe("/Volumes/Ephemeral/wt/other");
    expect(projectRowPath(root, undefined)).toBe(root);
  });
});

describe("workspaceRowClassName", () => {
  it("floors every row (incl. the one-line No project row) at 46dp, selected or not", () => {
    expect(WORKSPACE_ROW_MIN_HEIGHT_DP).toBeGreaterThanOrEqual(46);
    for (const selected of [true, false]) {
      expect(workspaceRowClassName(selected)).toContain("min-h-[46px]");
    }
  });

  it("clears 44.0dp after S22+ pixel rounding (420dpi = 2.625x)", () => {
    const density = 420 / 160;
    const px = Math.round(WORKSPACE_ROW_MIN_HEIGHT_DP * density);
    expect(px).toBeGreaterThanOrEqual(120);
    expect(px / density).toBeGreaterThanOrEqual(44);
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
