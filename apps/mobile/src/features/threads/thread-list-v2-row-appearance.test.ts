import { describe, expect, it } from "vite-plus/test";

import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { getThreadListV2RowAppearance as androidAppearance } from "./thread-list-v2-row-appearance.android";
import { getThreadListV2RowAppearance as defaultAppearance } from "./thread-list-v2-row-appearance";

const SCRIM = "rgba(16, 18, 24, 0.72)";
const theme = new Proxy({} as MobileThemeVariables, {
  get: (_target, key) => (key === "--color-screen" ? "rgba(0, 0, 0, 0)" : `var(${String(key)})`),
});

describe.each([
  ["android", androidAppearance],
  ["default", defaultAppearance],
] as const)("%s thread row appearance", (_platform, appearance) => {
  it("gives glass text a compact plate and never turns the row into a slab", () => {
    const row = appearance(theme, false, false, SCRIM);
    const { textPlateStyle, textPlateBlockStyle, ...rest } = row;
    const {
      textPlateStyle: solidPlate,
      textPlateBlockStyle: solidBlock,
      ...solid
    } = appearance(theme, false, false);
    expect(solidPlate).toBeUndefined();
    expect(solidBlock).toBeUndefined();
    expect(rest).toEqual(solid);
    expect(row.style?.backgroundColor).not.toBe(SCRIM);
    expect(textPlateStyle).toMatchObject({ backgroundColor: SCRIM });
    expect(textPlateStyle).not.toHaveProperty("alignSelf");
    expect(textPlateBlockStyle).toMatchObject({ backgroundColor: SCRIM, alignSelf: "flex-start" });
    expect(textPlateStyle).not.toHaveProperty("width");
    expect(textPlateStyle).not.toHaveProperty("flex");
  });

  it("is identical with glass off whether or not the scrim argument is passed", () => {
    expect(appearance(theme, false, false)).toEqual(appearance(theme, false, false, undefined));
    expect(appearance(theme, true, true)).toEqual(appearance(theme, true, true, undefined));
  });

  it("plates sidebar text only when a scrim is passed (Clear)", () => {
    expect(appearance(theme, true, false).textPlateStyle).toBeUndefined();
    expect(appearance(theme, true, false, SCRIM).textPlateStyle?.backgroundColor).toBe(SCRIM);
  });
});

it("keeps the selected fill on Android", () => {
  expect(androidAppearance(theme, false, true, SCRIM).style.backgroundColor).toBe(
    "var(--color-thread-selected)",
  );
});
