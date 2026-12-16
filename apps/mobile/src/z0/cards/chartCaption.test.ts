import { describe, expect, it } from "vite-plus/test";

import { chartCaption } from "./chartCaption";
import { Z0_GALLERY_CARDS } from "./cardGalleryFixtures";

describe("chartCaption", () => {
  it("never returns a bare unit glyph", () => {
    expect(chartCaption("k")).toBe("Values in k");
    expect(chartCaption("tokens")).toBe("Values in tokens");
  });

  it("omits the caption for empty or blank units", () => {
    expect(chartCaption(undefined)).toBeNull();
    expect(chartCaption("")).toBeNull();
    expect(chartCaption("  ")).toBeNull();
  });

  it("gives the gallery Chart card's unit context", () => {
    const chart = Z0_GALLERY_CARDS.find((card) => card.kind === "chart");
    const body = chart?.body as { readonly unit?: string } | undefined;
    expect(chartCaption(body?.unit)).toBe("Values in k");
  });
});
