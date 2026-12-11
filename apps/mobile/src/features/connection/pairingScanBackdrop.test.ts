import { describe, expect, it } from "vite-plus/test";

import { pairingScanBackdrop } from "./pairingScanBackdrop";

describe("pairingScanBackdrop", () => {
  it("uses theme surfaces rather than hard-coded greys", () => {
    const theme = {
      "--color-grouped-card": "#fdf2f8",
      "--color-subtle": "#f5e6ee",
      "--color-sheet-solid": "#ffffff",
    } as never;
    expect(pairingScanBackdrop(theme)).toEqual({ center: "#f5e6ee", edge: "#fdf2f8" });
    expect(JSON.stringify(pairingScanBackdrop(theme))).not.toMatch(/d8d8d8|d9d9dc|f4f4f5/i);
  });
});
