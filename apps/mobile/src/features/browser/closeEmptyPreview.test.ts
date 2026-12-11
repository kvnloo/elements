import { describe, expect, it } from "vite-plus/test";

import { shouldCloseEmptyPreview } from "./closeEmptyPreview";

describe("shouldCloseEmptyPreview", () => {
  it("closes a settled empty preview", () => {
    expect(shouldCloseEmptyPreview(true, 0, false)).toBe(true);
  });
  it("stays open while loading or non-empty", () => {
    expect(shouldCloseEmptyPreview(false, 0, false)).toBe(false);
    expect(shouldCloseEmptyPreview(true, 2, false)).toBe(false);
  });
  it("never closes in showcase builds so the surface is captured", () => {
    expect(shouldCloseEmptyPreview(true, 0, true)).toBe(false);
  });
});
