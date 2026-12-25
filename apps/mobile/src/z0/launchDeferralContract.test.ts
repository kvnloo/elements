// Source-level contract: modules that are not part of the first paint stay out of App.tsx's static
// imports and load through `afterLaunchSettled(() => require(...))`, so Metro evaluates them after
// the first frame has latched.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(SRC, file), "utf8");

describe("launch deferral contract", () => {
  it("loads the biometric approval host after the first latch, not at module evaluation", () => {
    const app = read("App.tsx");
    expect(app).not.toMatch(/^import .*z0\/BiometricApprovalSheet/mu);
    expect(app).toMatch(
      /afterLaunchSettled\(\s*\(\) =>\s*\(require\("\.\/z0\/BiometricApprovalSheet"\)[^)]*\)\)\s*\.BiometricApprovalHost/u,
    );
  });

  it("loads the z0 action host after the first latch, not at module evaluation", () => {
    const app = read("App.tsx");
    expect(app).not.toMatch(/^import .*z0\/actions\/Z0ActionHost/mu);
    expect(app).toMatch(
      /afterLaunchSettled\(\s*\(\) =>\s*\(require\("\.\/z0\/actions\/Z0ActionHost"\)[^)]*\)\)\s*\.Z0ActionHost/u,
    );
  });

  it("pre-warms the glass shader after the first latch, never at module evaluation", () => {
    const app = read("App.tsx");
    expect(app).not.toMatch(/^import .*glass\/GlassShaderPrewarm/mu);
    expect(app).toMatch(
      /afterLaunchSettled\(\s*\(\) =>\s*\(require\("\.\/z0\/glass\/GlassShaderPrewarm"\)[^)]*\)\)\s*\.GlassShaderPrewarm/u,
    );
  });

  it.each([
    ["ThreadArrangementHost", "features/threads/ThreadArrangementSheet"],
    ["ProjectChipIconRasterizer", "native/ProjectChipIconImages"],
    ["ResumeLockHost", "z0/ResumeLockHost"],
    ["SubscriptionUsageCoordinator", "widgets/SubscriptionUsageCoordinator"],
    ["ConnectDeviceApprovalCoordinator", "features/connection/ConnectDeviceApprovalCoordinator"],
  ])("loads %s after the first latch, not at module evaluation", (name, module) => {
    const app = read("App.tsx");
    expect(app).not.toMatch(new RegExp(`^import .*${module}`, "mu"));
    expect(app).toMatch(
      new RegExp(
        `const ${name} = afterLaunchSettled\\(\\s*\\(\\) =>\\s*\\(?\\s*\\(?require\\("\\./${module}"\\)`,
        "u",
      ),
    );
  });

  it("keeps NewTaskRouteScreen out of Stack's static imports", () => {
    expect(read("Stack.tsx")).not.toMatch(/^import .*NewTaskRouteScreen/mu);
    expect(read("lazy-route-screens.tsx")).toContain(
      'require("./features/threads/NewTaskRouteScreen")',
    );
  });

  it("holds the Calm Sparks fetch until the launch has settled", () => {
    expect(read("z0/sparks/CalmOpeningHost.tsx")).toContain("useZerSparks(useLaunchSettled())");
  });
});
