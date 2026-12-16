import * as NodeFS from "node:fs";
import { describe, expect, it, vi } from "vite-plus/test";

import { createScrollGate } from "./scroll-gate";

describe("createScrollGate", () => {
  it("starts enabled, disables while active, and notifies only on change", () => {
    const gate = createScrollGate();
    const listener = vi.fn();
    gate.subscribe(listener);
    expect(gate.isEnabled()).toBe(true);
    gate.setActive(true);
    gate.setActive(true);
    expect(gate.isEnabled()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    gate.setActive(false);
    expect(gate.isEnabled()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("stops notifying after unsubscribe", () => {
    const gate = createScrollGate();
    const listener = vi.fn();
    const unsubscribe = gate.subscribe(listener);
    unsubscribe();
    gate.setActive(true);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("scroll gate does not re-render the list screen", () => {
  const read = (file: string) => NodeFS.readFileSync(new URL(file, import.meta.url), "utf8");

  it("HomeScreen holds the gate store, not gate state", () => {
    const home = read("./HomeScreen.tsx");
    expect(home).toContain("swipeGate");
    expect(home).not.toContain("swipeEnabled");
  });

  it("the gate hook keeps no React state for the gate flag", () => {
    const swipe = read("./thread-swipe-actions.tsx");
    expect(swipe).not.toContain("setGateActive");
    expect(swipe).toContain("useScrollGateEnabled(props.dormant === true)");
  });
});
