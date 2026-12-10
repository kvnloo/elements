import { describe, expect, it } from "vite-plus/test";

import { updateFabScroll } from "./fab-scroll";

describe("updateFabScroll", () => {
  it("returns the same state object when a scroll frame changes nothing", () => {
    const state = { anchor: 40, expanded: true };
    expect(updateFabScroll(state, 45, 1_000)).toBe(state);
    expect(updateFabScroll(state, 40, 1_000)).toBe(state);
  });

  it("keeps collapse/expand behavior", () => {
    let state = { anchor: 0, expanded: true };
    state = updateFabScroll(state, 100, 1_000);
    expect(state).toEqual({ anchor: 100, expanded: false });
    state = updateFabScroll(state, 150, 1_000);
    expect(state).toEqual({ anchor: 150, expanded: false });
    state = updateFabScroll(state, 130, 1_000);
    expect(state).toEqual({ anchor: 130, expanded: true });
    expect(updateFabScroll(state, 3, 1_000)).toEqual({ anchor: 3, expanded: true });
  });
});
