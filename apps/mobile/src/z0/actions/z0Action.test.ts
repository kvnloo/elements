import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { drivingMode } from "./drivingMode";
import { registerZ0ActionEnv, runZ0Action } from "./z0Action";
import { isZ0VoiceTool, runZ0VoiceTool, z0ActionVoiceTools } from "./z0ActionVoice";

describe("lean z0 voice actions", () => {
  const calls: Array<string> = [];
  let unregister: () => void = () => {};

  beforeEach(() => {
    calls.length = 0;
    drivingMode.set(false);
    unregister = registerZ0ActionEnv({
      setThemeMode: (mode) => calls.push(`theme:${mode}`),
      navigate: (route) => calls.push(`nav:${route}`),
    });
  });

  afterEach(() => {
    unregister();
    drivingMode.set(false);
  });

  it("declares prefixed voice tools with strict schemas", () => {
    const tools = z0ActionVoiceTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(["z0_set_driving_mode", "z0_set_theme", "z0_navigate"]);
    expect(isZ0VoiceTool("z0_set_driving_mode")).toBe(true);
    expect(isZ0VoiceTool("z0_unknown")).toBe(false);
  });

  it("holds voice calls to the declared tool schema", () => {
    const wrongName = runZ0VoiceTool("z0_set_driving_mode", { enabled: false });
    expect(wrongName).toEqual({
      ok: false,
      error: { expected: ["on"], required: ["on"], got: ["enabled"] },
    });
    expect(runZ0VoiceTool("z0_set_driving_mode", {}).ok).toBe(false);
    expect(runZ0VoiceTool("z0_set_theme", { mode: "dark", extra: 1 }).ok).toBe(false);
    expect(calls).toEqual([]);
    expect(drivingMode.get()).toBe(false);

    const enabled = runZ0VoiceTool("z0_set_driving_mode", { on: true });
    expect(enabled).toMatchObject({ ok: true });
    expect(typeof enabled.instruction).toBe("string");
    expect(drivingMode.get()).toBe(true);
  });

  it("executes theme and navigation actions and refuses when unregistered", () => {
    expect(runZ0VoiceTool("z0_set_theme", { mode: "dark" })).toMatchObject({ ok: true });
    expect(runZ0VoiceTool("z0_navigate", { to: "usage" })).toMatchObject({ ok: true });
    expect(calls).toEqual(["theme:dark", "nav:SettingsUsage"]);

    unregister();
    expect(runZ0Action("set_theme", { mode: "light" }).ok).toBe(false);
  });
});
