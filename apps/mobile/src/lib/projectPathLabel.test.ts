import { describe, expect, it } from "vite-plus/test";

import { projectPathLabel } from "./projectPathLabel";

describe("projectPathLabel", () => {
  it("keeps the leaf and its parent, eliding the front (audit P1-1 sample)", () => {
    expect(
      projectPathLabel("/Volumes/Ephemeral/kanban/t_4fb8756d/base-terminal/workspace/t3code"),
    ).toBe("…/workspace/t3code");
  });
  it("leaves short paths alone and ignores trailing separators", () => {
    expect(projectPathLabel("/repo")).toBe("/repo");
    expect(projectPathLabel("/a/b/")).toBe("/a/b");
  });
  it("handles Windows separators", () => {
    expect(projectPathLabel("C:\\Users\\kvn\\code\\elements")).toBe("…\\code\\elements");
  });
  it("returns the input for an empty path", () => {
    expect(projectPathLabel("")).toBe("");
  });
});
