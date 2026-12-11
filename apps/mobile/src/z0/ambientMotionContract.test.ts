// Source-level contract: the app root mounts the global reduced-motion config, and every ambient
// loop is cancelled on unmount and while the app is backgrounded or inactive.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(SRC, file), "utf8");

describe("ambient motion contract", () => {
  it("mounts ReducedMotionConfig with ReduceMotion.System at the app root", () => {
    const app = read("App.tsx");
    expect(app).toContain("<ReducedMotionConfig mode={ReduceMotion.System} />");
    expect(app).toMatch(/import \{[^}]*ReducedMotionConfig[^}]*\} from "react-native-reanimated"/);
  });

  it("OrbMotion stops its clock on background and unmount", () => {
    const orb = read("z0/OrbMotion.tsx");
    expect(orb).toContain("AppState.addEventListener");
    expect(orb).toContain("return () => cancelAnimation(clock);");
  });

  it("LiveActivityDockPill gates the pulse on app activity and cancels on cleanup", () => {
    const pill = read("z0/dock/LiveActivityDockPill.tsx");
    expect(pill).toContain("useAppActive()");
    expect(pill).toContain("model.pulses && !reduceMotion && appActive");
    expect(pill).toContain("return () => cancelAnimation(pulse);");
  });

  it("CalmSparkCanvas gates the bob on app activity and cancels on cleanup", () => {
    const canvas = read("z0/sparks/CalmSparkCanvas.tsx");
    expect(canvas).toContain("useAppActive()");
    expect(canvas).toContain("reduceMotion || !appActive || hero === null");
    expect(canvas).toContain("return () => cancelAnimation(orbBob);");
  });

  it("useAppActive tracks AppState so inactive and background both stop loops", () => {
    const state = read("lib/appState.ts");
    expect(state).toContain('AppState.currentState === "active"');
  });
});
