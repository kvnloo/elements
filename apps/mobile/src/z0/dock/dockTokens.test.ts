// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { MOBILE_THEME_IDS, themeColorContrastRatio } from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";
import { LIGHT_EDGE_MIN_CONTRAST } from "../edgeSeparation";
import { DOCK_CAPSULE, DOCK_RADIUS, DOCK_SHADOW, resolveDockColors } from "./dockTokens";

describe("dock tokens", () => {
  it("match the main ThumbZoneDock geometry", () => {
    expect(DOCK_RADIUS).toBe(22);
    expect(DOCK_SHADOW).toEqual({
      shadowColor: "#000",
      shadowOpacity: 0.22,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 6,
    });
    expect(DOCK_CAPSULE).toMatchObject({ borderRadius: 22, borderWidth: 1, minHeight: 44 });
  });

  it.each(MOBILE_THEME_IDS)("%s hairline and rim hold >= 1.5:1 in light and dark", (id) => {
    for (const appearance of ["light", "dark"] as const) {
      const theme = getMobileThemeRuntimeVariables(id, appearance, "android");
      const colors = resolveDockColors(theme, appearance === "dark");
      for (const edge of [colors.border, colors.rim]) {
        expect(edge).toMatch(/^#[\da-f]{6}$/i);
        for (const ground of [colors.screen, colors.background]) {
          expect(themeColorContrastRatio(edge, ground)).toBeGreaterThanOrEqual(
            LIGHT_EDGE_MIN_CONTRAST - 0.02,
          );
        }
      }
    }
  });

  it("is the one source for the dock, the attached bar and the Thread quick actions", () => {
    const root = NodePath.resolve(__dirname, "..");
    for (const file of [
      "dock/ThumbZoneDock.tsx",
      "composer/AttachedComposer.tsx",
      "thread/ThreadQuickActionsBar.tsx",
    ]) {
      const source = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
      expect(source, file).toContain("resolveDockColors(");
      expect(source, file).not.toMatch(/shadowOpacity:\s*0\.16/);
    }
  });
});
