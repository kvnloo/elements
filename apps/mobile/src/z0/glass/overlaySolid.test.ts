import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { MOBILE_THEME_IDS } from "../../lib/mobileTheme";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";
import { resolveOverlayTokens } from "./overlayTokens";
import { contrast, parse, TEXT_CONTRAST_MINIMUM } from "./themeContrastAudit";
import { resolveReadableTheme, resolveWindowGlassPlan, WINDOW_GLASS_MODES } from "./windowGlass";

const INTENSITIES = [0.15, 0.65, 1] as const;
const BLUR_STRENGTHS = [0, 0.6, 1] as const;

const CASES = MOBILE_THEME_IDS.flatMap((themeId) =>
  (["light", "dark"] as const).flatMap((appearance) =>
    (["android", "ios"] as const).map((platform) => ({
      name: `${themeId} ${appearance} ${platform}`,
      themeId,
      appearance,
      platform,
    })),
  ),
);

function alpha(color: string | undefined): number {
  const parsed = color ? parse(color) : null;
  if (!parsed) throw new Error(`unparseable color ${String(color)}`);
  return parsed[3];
}

function rgb(color: string): readonly [number, number, number] {
  const [r, g, b] = parse(color)!;
  return [r, g, b];
}

describe("overlay-solid stays opaque under every glass mode", () => {
  it.each(CASES)("$name", ({ themeId, appearance, platform }) => {
    const base = getMobileThemeRuntimeVariables(themeId, appearance, platform);
    expect(alpha(base["--color-overlay-solid"])).toBe(1);
    for (const mode of WINDOW_GLASS_MODES) {
      for (const blurSupported of [false, true]) {
        for (const intensity of INTENSITIES) {
          for (const strength of BLUR_STRENGTHS) {
            const label = `${mode} blur=${blurSupported} depth=${intensity} strength=${strength}`;
            const plan = resolveWindowGlassPlan(mode, blurSupported, intensity, strength);
            const { variables } = resolveReadableTheme(base, plan);
            if (plan) expect(alpha(variables["--color-screen"]), label).toBe(0);
            expect(alpha(variables["--color-overlay-solid"]), label).toBe(1);

            const tokens = resolveOverlayTokens(variables, appearance);
            expect(alpha(tokens.tint), label).toBe(1);
            const surface = rgb(tokens.tint);
            expect(contrast(rgb(tokens.ink), surface), label).toBeGreaterThanOrEqual(
              TEXT_CONTRAST_MINIMUM,
            );
            expect(contrast(rgb(tokens.danger), surface), label).toBeGreaterThanOrEqual(
              TEXT_CONTRAST_MINIMUM,
            );
            expect(
              contrast(
                rgb(variables["--color-foreground"]),
                rgb(variables["--color-overlay-solid"]),
              ),
              label,
            ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MINIMUM);
          }
        }
      }
    }
  });
});

describe("overlay tokens flatten against an opaque base", () => {
  it("ignores a cleared screen and sheet instead of inheriting their alpha", () => {
    const tokens = resolveOverlayTokens(
      {
        "--color-screen": "#10101000",
        "--color-sheet-solid": "#20202000",
        "--color-overlay-solid": "#202020",
        "--color-foreground": "#f0f0f0",
      },
      "dark",
    );
    expect(tokens.tint).toBe("#202020");
  });
});

describe("Z0GlassPopover dims what is behind it", () => {
  it("lays the same scrim as the thread preview overlay under the menu", () => {
    const popover = NodeFS.readFileSync(new URL("./Z0GlassPopover.tsx", import.meta.url), "utf8");
    const preview = NodeFS.readFileSync(
      new URL("../thread/Z0ThreadPreviewOverlay.tsx", import.meta.url),
      "utf8",
    );
    const scrim = /POPOVER_SCRIM = "(rgba\([^"]+\))"/.exec(popover)?.[1];
    expect(scrim).toBeDefined();
    expect(preview).toContain(`backgroundColor: "${scrim}"`);
    expect(popover).toContain("backgroundColor: POPOVER_SCRIM");
  });
});

describe("leaking overlays paint on overlay-solid", () => {
  const files = [
    "../../components/ui/FitSheet.android.tsx",
    "../../components/ui/FilePreviewModal.android.tsx",
    "../../components/ui/FormSection.android.tsx",
    "../../components/AssistantCitationSheet.tsx",
    "../../features/threads/ThreadWorkspaceSheet.tsx",
    "../../features/threads/McpSignInSheet.tsx",
    "../../features/threads/LinkRequestCard.tsx",
    "../../features/threads/NewTaskContextPickerScreens.tsx",
    "../gestures/Z0RadialWheelHost.tsx",
    "../../lib/nativeTheme.ts",
  ];
  it.each(files)("%s", (file) => {
    const source = NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");
    expect(source).toMatch(/overlay-solid/);
    expect(source).not.toMatch(/bg-sheet-solid|"--color-sheet-solid"/);
  });
});
