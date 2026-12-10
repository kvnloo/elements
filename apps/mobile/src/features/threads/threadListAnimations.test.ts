import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => {
  const chain = { duration: () => chain, reduceMotion: () => chain, id: "linear" };
  return { LinearTransition: chain, ReduceMotion: { System: "system" } };
});

import {
  THREAD_LIST_ROW_LAYOUT,
  threadListAnimatesLayout,
  threadListItemLayoutAnimation,
} from "./threadListAnimations";

describe("threadListItemLayoutAnimation", () => {
  it("is undefined on Android so LegendList keeps distance-based container reuse", () => {
    expect(threadListItemLayoutAnimation("android")).toBeUndefined();
  });
  it("keeps the linear row transition on iOS and other platforms", () => {
    expect(threadListItemLayoutAnimation("ios")).toBe(THREAD_LIST_ROW_LAYOUT);
    expect(threadListItemLayoutAnimation("web")).toBe(THREAD_LIST_ROW_LAYOUT);
    expect(THREAD_LIST_ROW_LAYOUT).toMatchObject({ id: "linear" });
  });
});

describe("threadListAnimatesLayout", () => {
  it("is false on Android so a swipe dismissal collapses through the row's own animation", () => {
    expect(threadListAnimatesLayout("android")).toBe(false);
  });
  it("is true where the list animates item layout", () => {
    expect(threadListAnimatesLayout("ios")).toBe(true);
  });
});
