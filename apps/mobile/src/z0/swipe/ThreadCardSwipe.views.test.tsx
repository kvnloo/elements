import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const gesture = vi.hoisted(() => ({
  /** Timing completion callbacks, flushed by the test to stand in for the UI thread finishing. */
  done: [] as Array<(finished: boolean) => void>,
  config: null as null | {
    onUpdate: (event: { translationX: number }) => void;
    onActivate: (event: { absoluteX: number }) => void;
    onDeactivate: (event: { translationX: number; velocityX: number; canceled: boolean }) => void;
  },
}));

type Kids = { readonly children?: ReactNode };

// Each mocked native host renders one data-host element, so counting them counts Android Views.
vi.mock("react-native", () => ({
  View: ({ children }: Kids) => <div data-host="View">{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  AccessibilityInfo: {},
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1, scale: 3 }),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: Kids) => <>{children}</>,
  usePanGesture: (config: NonNullable<typeof gesture.config>) => {
    gesture.config = config;
    return {};
  },
}));
vi.mock("react-native-reanimated", async () => {
  const { useRef } = await import("react");
  return {
    default: {
      View: ({ children, testID }: Kids & { readonly testID?: string }) => (
        <div data-host="View" data-testid={testID}>
          {children}
        </div>
      ),
    },
    Extrapolation: { CLAMP: "clamp" },
    interpolate: () => 0,
    interpolateColor: () => "#000",
    runOnJS: <F,>(fn: F) => fn,
    useAnimatedStyle: () => ({}),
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
    withDelay: (_ms: number, value: unknown) => value,
    withSequence: (...values: unknown[]) => values.at(-1),
    withTiming: (value: unknown, _config?: unknown, done?: (finished: boolean) => void) => {
      if (done) gesture.done.push(done);
      return value;
    },
  };
});
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("gt-react-native", () => ({
  useGT: () => (strings: TemplateStringsArray) => strings[0],
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Kids) => <span data-host="Text">{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => <span data-host="Symbol" />,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeVariables: {
      "--color-card-alt": "#181a17",
      "--color-primary": "#3b82f6",
      "--color-update-foreground": "#22c55e",
    },
    themeAppearance: "dark",
  }),
}));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => false }));
vi.mock("../gestures/z0Haptics", () => ({ z0Haptics: { confirm() {}, detent() {}, tick() {} } }));
vi.mock("../nav/pagerMotion", () => ({ criticalProgress: undefined }));
vi.mock("../motion/layoutFreeMotion", () => ({
  swipeUnderlayContentStyle: () => ({}),
  swipeUnderlayWindowStyle: () => ({}),
}));

import { ThreadCardSwipe } from "./ThreadCardSwipe";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const count = (host: HTMLElement, name: string) =>
  host.querySelectorAll(`[data-host="${name}"]`).length;

describe("ThreadCardSwipe lazy tray and wash", () => {
  const roots: Array<{ unmount: () => void }> = [];
  afterEach(() => {
    for (const root of roots.splice(0)) act(() => root.unmount());
    gesture.config = null;
    gesture.done = [];
  });

  function mount(onCommit = vi.fn()) {
    const host = document.createElement("div");
    const root = createRoot(host);
    roots.push(root);
    act(() =>
      root.render(
        <ThreadCardSwipe canSnooze onCommit={onCommit}>
          <span data-testid="row" />
        </ThreadCardSwipe>,
      ),
    );
    return { host, onCommit };
  }

  it("renders only the clip frame and card at rest", () => {
    const { host } = mount();
    expect(count(host, "View")).toBeLessThanOrEqual(2);
    expect(count(host, "Symbol")).toBe(0);
    expect(count(host, "Text")).toBe(0);
    expect(host.querySelector('[data-testid="thread-card-settle-wash"]')).toBeNull();
    expect(host.querySelector('[data-testid="row"]')).not.toBeNull();
  });

  it("mounts the tray on swipe activation and unmounts it once the card returns", () => {
    const { host, onCommit } = mount();
    act(() => gesture.config?.onActivate({ absoluteX: 120 }));
    expect(count(host, "Symbol")).toBe(2);
    expect(count(host, "Text")).toBe(2);

    act(() => gesture.config?.onDeactivate({ translationX: 10, velocityX: 0, canceled: true }));
    // Still mid-return: the tray stays until the card is back at rest.
    expect(count(host, "Symbol")).toBe(2);
    act(() => gesture.done.splice(0).forEach((done) => done(true)));
    expect(count(host, "Symbol")).toBe(0);
    expect(count(host, "Text")).toBe(0);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("keeps the tray when a new swipe interrupts the return", () => {
    const { host } = mount();
    act(() => gesture.config?.onActivate({ absoluteX: 120 }));
    act(() => gesture.config?.onDeactivate({ translationX: 10, velocityX: 0, canceled: true }));
    act(() => gesture.done.splice(0).forEach((done) => done(false)));
    expect(count(host, "Symbol")).toBe(2);
  });

  it("mounts the settle wash only for a settle commit and unmounts it when finished", () => {
    const { host, onCommit } = mount();
    act(() => gesture.config?.onActivate({ absoluteX: 120 }));
    act(() => gesture.config?.onUpdate({ translationX: 380 }));
    expect(host.querySelector('[data-testid="thread-card-settle-wash"]')).toBeNull();
    act(() => gesture.config?.onDeactivate({ translationX: 380, velocityX: 0, canceled: false }));
    expect(onCommit).toHaveBeenCalledWith("settle");
    expect(host.querySelector('[data-testid="thread-card-settle-wash"]')).not.toBeNull();
    act(() => gesture.done.splice(0).forEach((done) => done(true)));
    expect(host.querySelector('[data-testid="thread-card-settle-wash"]')).toBeNull();
  });
});
