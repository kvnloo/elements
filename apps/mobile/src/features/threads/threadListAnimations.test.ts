import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => {
  const chain = { duration: () => chain, reduceMotion: () => chain, id: "linear" };
  return { LinearTransition: chain, ReduceMotion: { System: "system" } };
});

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("react-native");
});

async function load(os: string) {
  vi.resetModules();
  vi.doMock("react-native", () => ({ Platform: { OS: os } }));
  return (await import("./threadListAnimations")).THREAD_LIST_ROW_LAYOUT;
}

describe("THREAD_LIST_ROW_LAYOUT", () => {
  it("is disabled on Android so rows register no layout transition", async () => {
    expect(await load("android")).toBeUndefined();
  });
  it("keeps the linear transition on iOS", async () => {
    expect(await load("ios")).toMatchObject({ id: "linear" });
  });
});
