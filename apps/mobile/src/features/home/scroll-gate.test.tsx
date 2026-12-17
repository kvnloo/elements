import { act, use, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", async () => {
  const { useRef } = await import("react");
  return {
    useSharedValue: <T,>(initial: T) => {
      const ref = useRef<{ value: T; get: () => T; set: (next: T) => void } | null>(null);
      ref.current ??= {
        value: initial,
        get() {
          return this.value;
        },
        set(next: T) {
          this.value = next;
        },
      };
      return ref.current;
    },
  };
});

import { SwipeableScrollGateContext, createScrollGate } from "./scroll-gate";
import { useSwipeableScrollGate } from "./thread-swipe-actions";
import { SwipeableScrollGateProvider } from "./thread-swipe-actions";

vi.mock("../../lib/list-scroll-activity", () => ({ setListScrolling: () => {} }));
vi.mock("gt-react-native", () => ({ msg: () => "", useMessages: () => () => "" }));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: () => null,
  View: () => null,
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1, scale: 3 }),
}));
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({ default: () => null }));
vi.mock("expo-haptics", () => ({}));
vi.mock("@react-native-menu/menu", () => ({}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../settings/appearance/useScaledTextRole", () => ({ useScaledTextRole: () => ({}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const scroll = (y: number) =>
  ({ nativeEvent: { contentOffset: { y } } }) as Parameters<
    ReturnType<typeof useSwipeableScrollGate>["scrollGateHandlers"]["onScroll"]
  >[0];

describe("scroll gate", () => {
  const roots: Array<{ unmount: () => void }> = [];
  afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    vi.useRealTimers();
  });

  it("flips the shared value without re-rendering the list, rows, or gesture config", () => {
    vi.useFakeTimers();
    const renders = { home: 0, row: 0, activations: 0 };
    let handlers!: ReturnType<typeof useSwipeableScrollGate>["scrollGateHandlers"];
    let gate!: ReturnType<typeof useSwipeableScrollGate>["gate"];
    const seen: Array<unknown> = [];

    function Row() {
      renders.row++;
      seen.push(use(SwipeableScrollGateContext));
      return null;
    }
    function Home({ children }: { readonly children: ReactNode }) {
      renders.home++;
      const result = useSwipeableScrollGate();
      handlers = result.scrollGateHandlers;
      gate = result.gate;
      // Mirrors HomeScreen: activation follows the gate through the store, not React state.
      useEffect(() => {
        const activate = () => {
          if (!result.gate.isBlocked()) renders.activations++;
        };
        activate();
        return result.gate.subscribe(activate);
      }, [result.gate]);
      return (
        <SwipeableScrollGateProvider gate={result.gate}>{children}</SwipeableScrollGateProvider>
      );
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    roots.push(root);
    act(() =>
      root.render(
        <Home>
          <Row />
        </Home>,
      ),
    );
    expect(renders).toEqual({ home: 1, row: 1, activations: 1 });

    act(() => {
      handlers.onScrollBeginDrag(scroll(0));
      handlers.onScroll(scroll(40));
    });
    expect(gate.isBlocked()).toBe(true);
    expect(gate.blocked.get()).toBe(true);

    act(() => {
      handlers.onScrollEndDrag();
      vi.advanceTimersByTime(200);
    });
    expect(gate.isBlocked()).toBe(false);
    expect(gate.blocked.get()).toBe(false);

    expect(renders.home).toBe(1);
    expect(renders.row).toBe(1);
    // Reopening the gate re-activates visible rows exactly once more.
    expect(renders.activations).toBe(2);
    expect(new Set(seen).size).toBe(1);
  });

  it("notifies subscribers only on a real change", () => {
    const gate = createScrollGate({ get: () => false, set: () => {} } as never);
    const listener = vi.fn();
    const off = gate.subscribe(listener);
    gate.set(false);
    gate.set(true);
    gate.set(true);
    gate.set(false);
    off();
    gate.set(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
