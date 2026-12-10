import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { RowPressable } from "../../components/ui/RowPressable";
import { useRowPressWheel } from "../../z0/gestures/useRowPressWheel";
import { threadListAnimatesLayout, threadListItemLayoutAnimation } from "./threadListAnimations";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-native", () => {
  const Container = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Platform: { OS: "android" },
    Pressable: ({ children }: { children: () => ReactNode }) => <div>{children()}</div>,
    View: Container,
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});
vi.mock("react-native-gesture-handler", () => {
  const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain }) as Record<
    string,
    unknown
  >;
  return {
    Gesture: { Hover: () => chain },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
    PointerType: { MOUSE: 0, STYLUS: 1 },
  };
});
vi.mock("react-native-reanimated", () => ({
  LinearTransition: { duration: () => ({ reduceMotion: () => ({}) }) },
  ReduceMotion: { System: "system" },
}));
vi.mock("../../z0/nav/pagerGestureContext", async () => {
  const { createContext } = await import("react");
  return { PagerGestureContext: createContext(null) };
});
vi.mock("../../z0/gestures/useZ0Handedness", () => ({
  useZ0Handedness: () => ({ layout: { isLeft: false } }),
}));
vi.mock("../../z0/gestures/z0Haptics", () => ({
  z0Haptics: { press: vi.fn(), touch: vi.fn(), keep: vi.fn() },
}));
vi.mock("../../z0/gestures/rowPressStore", () => ({
  rowPress: { arm: vi.fn(), fire: vi.fn(), move: vi.fn(), cancel: vi.fn(), release: vi.fn() },
}));

const lifecycle = { mounts: 0, unmounts: 0 };
const probe: { triggered: { current: boolean } | null } = { triggered: null };

function Probe() {
  useEffect(() => {
    lifecycle.mounts += 1;
    return () => {
      lifecycle.unmounts += 1;
    };
  }, []);
  return null;
}

// Mirrors ThreadListV2Row: one component instance, rebound to another thread by LegendList.
function Row(props: { readonly identity: string }) {
  const wheel = useRowPressWheel({
    enabled: true,
    identity: props.identity,
    actions: () => [],
    onFire: () => {},
    reducedMotion: false,
  });
  const { triggeredRef } = wheel;
  useEffect(() => {
    probe.triggered = triggeredRef;
  }, [triggeredRef]);
  return (
    <RowPressable accessibilityLabel={props.identity} {...wheel.handlers}>
      <Probe />
      <span data-identity={props.identity} />
    </RowPressable>
  );
}

const roots: Array<ReturnType<typeof createRoot>> = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  lifecycle.mounts = 0;
  lifecycle.unmounts = 0;
  probe.triggered = null;
});

function mount(identity: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(<Row identity={identity} />));
  return {
    container,
    rebind: (next: string) => act(() => root.render(<Row identity={next} />)),
  };
}

it("rebinds RowPressable to another thread in place without remounting its subtree", () => {
  const { container, rebind } = mount("env:thread-a");
  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
  expect(container.querySelector("[data-identity]")?.getAttribute("data-identity")).toBe(
    "env:thread-a",
  );

  rebind("env:thread-b");
  rebind("env:thread-c");

  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
  expect(container.querySelector("[data-identity]")?.getAttribute("data-identity")).toBe(
    "env:thread-c",
  );
});

it("does not carry a fired press from thread A into thread B, but keeps it for the same thread", () => {
  const { rebind } = mount("env:thread-a");
  probe.triggered!.current = true;

  rebind("env:thread-a");
  expect(probe.triggered!.current).toBe(true);

  rebind("env:thread-b");
  expect(probe.triggered!.current).toBe(false);
});

it("keeps the Android layout-animation gate so swipe-dismiss collapses via ThreadSwipeable", () => {
  expect(threadListItemLayoutAnimation("android")).toBeUndefined();
  expect(threadListItemLayoutAnimation("ios")).toBeDefined();
  expect(threadListAnimatesLayout("android")).toBe(false);
  expect(threadListAnimatesLayout("ios")).toBe(true);
});

it("never puts a per-thread key on RowPressable in ThreadListV2Row (keyless recycled children)", () => {
  const source = NodeFS.readFileSync(
    NodePath.resolve("src/features/threads/thread-list-v2-items.tsx"),
    "utf8",
  );
  expect([...source.matchAll(/<RowPressable\b/g)].length).toBeGreaterThanOrEqual(2);
  // LegendList omits `key` on recycled children, so a key here remounts the whole subtree on rebind.
  expect(source).not.toMatch(/<RowPressable\s+key=/);
});
