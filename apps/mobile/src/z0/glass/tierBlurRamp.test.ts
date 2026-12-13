import * as NodeFS from "node:fs";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./native-window-glass", () => ({ readThermalHeadroom: () => 0 }));

const { TIER_BLUR_SCALE, TIER_RAMP_STEPS, rampedTierScale } = await import("./useGlassTier");

describe("thermal tier blur ramp", () => {
  it("eases from one tier's scale to the next without a jump", () => {
    const from = TIER_BLUR_SCALE.prism;
    const to = TIER_BLUR_SCALE.frost;
    const steps = Array.from({ length: TIER_RAMP_STEPS + 1 }, (_, step) =>
      rampedTierScale(from, to, step, TIER_RAMP_STEPS),
    );
    expect(steps[0]).toBe(from);
    expect(steps.at(-1)).toBe(to);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!).toBeLessThanOrEqual(steps[i - 1]!);
      expect(Math.abs(steps[i]! - steps[i - 1]!)).toBeLessThan(Math.abs(to - from) / 2);
    }
  });

  it("clamps outside the ramp", () => {
    expect(rampedTierScale(0, 1, -3, 8)).toBe(0);
    expect(rampedTierScale(0, 1, 99, 8)).toBe(1);
    expect(rampedTierScale(0, 1, 1, 0)).toBe(1);
  });

  it("the backdrop reads the ramped scale, not the raw tier table", () => {
    const provider = NodeFS.readFileSync(
      new URL(
        "../../features/settings/appearance/AppearancePreferencesProvider.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(provider).toContain("useTierBlurScale(glassTier, reducedMotion)");
    expect(provider).not.toContain("TIER_BLUR_SCALE[glassTier]");
  });
});
