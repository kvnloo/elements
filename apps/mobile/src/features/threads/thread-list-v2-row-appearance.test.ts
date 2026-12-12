import { describe, expect, it } from "vite-plus/test";

import type { MobileThemeVariables } from "../../lib/mobileTheme";
import { GLASS_ROW_CARD_GUTTER } from "../../z0/glass/glassTextScrim";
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
  it("backs Home rows with the text scrim and widens gutters in glass mode", () => {
    const row = appearance(theme, false, false, SCRIM);
    expect(row.style?.backgroundColor).toBe(SCRIM);
    expect(row.swipeContainerStyle).toMatchObject(GLASS_ROW_CARD_GUTTER);
    expect(row.providerIconSurfaceColor).toBe(SCRIM);
    expect(row.className).toBeUndefined();
  });

  it("keeps the swipe track transparent so gutters stay bare glass", () => {
    expect(appearance(theme, false, false, SCRIM).swipeBackgroundColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("leaves solid mode and the sidebar pane untouched", () => {
    expect(appearance(theme, false, false)).toEqual(appearance(theme, false, false, undefined));
    expect(appearance(theme, true, false, SCRIM)).toEqual(appearance(theme, true, false));
    expect(appearance(theme, false, false).style?.backgroundColor).not.toBe(SCRIM);
  });
});

it("keeps the selected fill over the scrim on Android", () => {
  expect(androidAppearance(theme, false, true, SCRIM).style.backgroundColor).toBe(
    "var(--color-thread-selected)",
  );
});
