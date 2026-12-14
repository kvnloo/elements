import { describe, expect, it } from "vite-plus/test";

import {
  THEME_TILE_MAX_LABEL_LINES,
  THEME_TILE_MIN_HEIGHT_DP,
  themeTileBasisPercent,
  themeTileColumns,
} from "./themeTileLayout";

describe("themeTileColumns", () => {
  it("keeps the 4-column rail at 0.65x, 0.85x and 1.0x", () => {
    for (const scale of [0.65, 0.85, 1, 1.15]) expect(themeTileColumns(scale)).toBe(4);
  });

  it("steps to 3 then 2 columns as the font grows (1.3x, 2.0x)", () => {
    expect(themeTileColumns(1.3)).toBe(3);
    expect(themeTileColumns(1.6)).toBe(3);
    expect(themeTileColumns(2)).toBe(2);
  });

  it("falls back to the default rail for a non-finite scale", () => {
    expect(themeTileColumns(Number.NaN)).toBe(4);
  });

  it("gives an 8-theme rail wide tiles at 2.0x: 4 rows of 2", () => {
    const columns = themeTileColumns(2);
    expect(Math.ceil(8 / columns)).toBe(4);
    expect(themeTileBasisPercent(columns)).toBe("47%");
  });
});

describe("tile sizing", () => {
  it("never makes columns overflow a row (basis * columns + gaps <= 100%)", () => {
    for (const columns of [2, 3, 4]) {
      const basis = Number.parseInt(themeTileBasisPercent(columns), 10);
      expect(basis * columns).toBeLessThanOrEqual(100 - columns);
    }
  });

  it("keeps >= 44dp touch targets and allows a two-line label", () => {
    expect(THEME_TILE_MIN_HEIGHT_DP).toBeGreaterThanOrEqual(44);
    expect(THEME_TILE_MAX_LABEL_LINES).toBe(2);
  });
});
