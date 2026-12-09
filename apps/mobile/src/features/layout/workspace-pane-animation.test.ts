import { describe, expect, it, vi } from "vite-plus/test";

const withTiming = vi.hoisted(() => vi.fn((target: number) => ({ animatingTo: target })));
vi.mock("react-native-reanimated", () => ({
  Easing: { inOut: () => () => 0, cubic: () => 0 },
  ReduceMotion: { System: "system" },
  withTiming,
}));

import { movePaneTo } from "./workspace-pane-animation";

function sharedValue(initial: unknown) {
  let current = initial;
  return {
    get: () => current,
    set: vi.fn((next: unknown) => {
      current = next;
    }),
  };
}

describe("movePaneTo", () => {
  it("starts no animation for a pane already at its target (cold-launch mount)", () => {
    const value = sharedValue(72);
    movePaneTo(value as never, 72);
    expect(withTiming).not.toHaveBeenCalled();
    expect(value.set).not.toHaveBeenCalled();
  });

  it("animates a pane that has to move", () => {
    const value = sharedValue(0);
    movePaneTo(value as never, 320);
    expect(withTiming).toHaveBeenCalledWith(320, expect.objectContaining({ duration: 260 }));
    expect(value.set).toHaveBeenCalledWith({ animatingTo: 320 });
  });
});
