import { describe, expect, it } from "vite-plus/test";

import { LIVING_NIGHT } from "./pywalPipeline";
import { resolveGlassSource } from "./pywalSource";

const base = { oneUiPrimary: null, matchMyScreenOptIn: false, matchMyScreen: null };
const desktop = JSON.stringify({ surface: "101820", onSurface: "e0e0e0", primary: "ff8800" });
const blackDesktop = JSON.stringify({ surface: "000000", onSurface: "ffffff", primary: "000000" });

describe("resolveGlassSource", () => {
  it("uses a pushed desktop palette over the One UI accent", () => {
    const r = resolveGlassSource({ ...base, desktopJson: desktop, oneUiPrimary: "#3366ff" });
    expect(r.result.source).toBe("desktop");
    expect(r.palettes.dark.primary).toBe("#ff8800");
  });
  it("rejects a black desktop seed and falls to the One UI accent", () => {
    const r = resolveGlassSource({ ...base, desktopJson: blackDesktop, oneUiPrimary: "#3366ff" });
    expect(r.result.source).toBe("one-ui-accent");
    expect(r.palettes.dark.primary).toBe("#3366ff");
  });
  it("falls to Living Night when nothing usable exists, and ignores Match My Screen until opted in", () => {
    const off = resolveGlassSource({
      ...base,
      desktopJson: blackDesktop,
      matchMyScreen: ["#00ff88"],
    });
    expect(off.result.source).toBe("living-night");
    expect(off.palettes.dark.primary).toBe(LIVING_NIGHT.primary);
    const on = resolveGlassSource({
      ...base,
      desktopJson: null,
      matchMyScreen: ["#00ff88"],
      matchMyScreenOptIn: true,
    });
    expect(on.result.source).toBe("match-screen");
  });
  it("treats malformed JSON as no desktop palette", () => {
    expect(resolveGlassSource({ ...base, desktopJson: "{nope" }).result.source).toBe(
      "living-night",
    );
  });
});
