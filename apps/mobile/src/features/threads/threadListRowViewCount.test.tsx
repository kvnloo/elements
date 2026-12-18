import type { ComponentProps, ReactNode } from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
// Counts native host views per Android ThreadListV2Row: RN, RNGH, Reanimated and SVG primitives
// become counting hosts while the row code runs for real. Only RNGH ReanimatedSwipeable is
// mirrored from source; the drift guard at the bottom pins that mirror.
// from the installed source (see the drift guard at the bottom).

const hosts = vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  const host = (type: string) => {
    const Host = (props: { readonly children?: ReactNode } & Record<string, unknown>) => {
      const { children, ...rest } = props;
      const attrs: Record<string, string> = {};
      if (typeof rest.testID === "string") attrs["data-testid"] = rest.testID;
      return createElement("div", { "data-host": type, ...attrs }, children as ReactNode);
    };
    return Host;
  };
  const permissive = () =>
    new Proxy(
      { __esModule: true },
      {
        has: () => true,
        get: (target, key) =>
          key === "then"
            ? undefined
            : key in target
              ? (target as Record<string | symbol, unknown>)[key]
              : () => ({}),
      },
    );
  return { host, permissive };
});

vi.mock("react-native", () => {
  const { host } = hosts;
  const View = host("View");
  return {
    View,
    Text: host("Text"),
    Image: host("Image"),
    ScrollView: host("ScrollView"),
    Pressable: (props: Record<string, unknown>) => {
      const children = props.children;
      const Host = host("View");
      return Host({
        ...(props as object),
        children: typeof children === "function" ? children({ pressed: false }) : children,
      });
    },
    Platform: { OS: "android", select: (o: Record<string, unknown>) => o.android ?? o.default },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) =>
        Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : (s ?? undefined),
      absoluteFill: {},
      hairlineWidth: 1,
    },
    I18nManager: { isRTL: false },
    PixelRatio: { get: () => 1, getFontScale: () => 1 },
    useWindowDimensions: () => ({ width: 412, height: 915, scale: 2.6, fontScale: 1 }),
    useColorScheme: () => "light",
    AccessibilityInfo: {
      isScreenReaderEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    Dimensions: { get: () => ({ width: 412, height: 915, scale: 2.6, fontScale: 1 }) },
    Appearance: { getColorScheme: () => "light" },
    Alert: { alert: () => {} },
    Linking: { openURL: () => {} },
    Share: { share: () => {} },
  };
});

vi.mock("react-native-svg", () => {
  const { host } = hosts;
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      has: () => true,
      get: (target, key) => {
        if (key === "then") return undefined;
        if (key in target) return (target as Record<string | symbol, unknown>)[key];
        const name = String(key);
        if (!cache.has(name)) cache.set(name, host(name === "default" ? "Svg" : `RNSVG.${name}`));
        return cache.get(name);
      },
    },
  );
});

vi.mock("react-native-reanimated", () => {
  const { host } = hosts;
  const sv = <T,>(initial: T) => ({ value: initial, get: () => initial, set: () => {} });
  const Animated = { View: host("Animated.View") };
  return {
    default: Animated,
    ...Animated,
    useSharedValue: sv,
    useAnimatedStyle: () => ({}),
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    runOnUI: (fn: unknown) => fn,
    runOnJS: (fn: unknown) => fn,
    withTiming: (v: unknown) => v,
    withSpring: (v: unknown) => v,
    cancelAnimation: () => {},
    interpolate: () => 0,
    Extrapolation: { CLAMP: "clamp" },
    Easing: { out: () => () => 0, cubic: () => 0, bezier: () => () => 0, linear: () => 0 },
    ReduceMotion: { System: "system", Never: "never" },
    LinearTransition: { duration: () => ({ reduceMotion: () => undefined }) },
  };
});

vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  Gesture: new Proxy({}, { get: () => () => new Proxy({}, { get: () => () => ({}) }) }),
}));

vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => {
  const { host } = hosts;
  const AnimatedView = host("Animated.View");
  const GestureDetector = ({ children }: { children?: ReactNode }) => children;
  // Mirrors RNGH 3.5.0 ReanimatedSwipeable.js swipeableComponent + leftElement/rightElement.
  const Swipeable = (props: {
    readonly children?: ReactNode;
    readonly renderLeftActions?: (...args: unknown[]) => ReactNode;
    readonly renderRightActions?: (...args: unknown[]) => ReactNode;
    readonly testID?: string;
  }) => {
    const none = { value: 0 };
    // Unpatched RNGH: the left wrapper pair always mounts.
    const left = AnimatedView({
      children: [props.renderLeftActions?.(none, none, {}), AnimatedView({})],
    });
    const right = AnimatedView({
      children: [props.renderRightActions?.(none, none, {}), AnimatedView({})],
    });
    return AnimatedView({
      children: [
        left,
        right,
        GestureDetector({ children: AnimatedView({ children: props.children }) }),
      ],
    });
  };
  return { default: Swipeable };
});

// AppSymbol.android re-exports types from expo-symbols; its TS build cannot load under Node.
vi.mock("expo-symbols", () => ({}));
vi.mock("expo", () => hosts.permissive());
vi.mock("expo-modules-core", () => hosts.permissive());
vi.mock("expo-clipboard", () => hosts.permissive());
vi.mock("expo-crypto", () => hosts.permissive());
vi.mock("expo-constants", () => ({ default: { expoConfig: {}, executionEnvironment: "bare" } }));
vi.mock("expo-secure-store", () => hosts.permissive());
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../lib/copyThreadReference", () => ({ copyThreadReference: () => {} }));
vi.mock("./turnThreadIntoProject", () => ({
  canTurnThreadIntoProject: () => false,
  turnThreadIntoProject: () => {},
}));
vi.mock("uniwind", () => ({
  withUniwind: (c: unknown) => c,
  useUniwind: () => ({ theme: "light" }),
  Uniwind: { currentTheme: "light" },
}));
vi.mock("expo-haptics", () => ({
  impactAsync: () => Promise.resolve(),
  ImpactFeedbackStyle: { Medium: "medium", Light: "light" },
  selectionAsync: () => Promise.resolve(),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => "light" }));
vi.mock("../../lib/clock", () => ({ useNowAfter: () => Date.now() }));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => false }));
vi.mock("../../lib/useHoverGesture", () => ({
  useHoverGesture: () => ({ hovered: false, hoverGesture: {} }),
}));
vi.mock("../../z0/flag", () => ({ Z0LIVE_ENABLED: false }));
vi.mock("../../z0/swipe/swipeMode", () => ({ useRowSwipeMode: () => "legacy" }));
vi.mock("../../z0/swipe/ThreadCardSwipe", () => ({ ThreadCardSwipe: () => null }));
vi.mock("../../z0/swipe/swipeReceipt", () => ({
  rememberSnoozePreset: () => {},
  pickSnoozePreset: () => undefined,
  showReceipt: () => {},
}));
vi.mock("../../z0/gestures/useRowPressWheel", () => ({
  useRowPressWheel: () => ({ handlers: {}, triggeredRef: { current: false } }),
}));
vi.mock("../../z0/motion/threadWindowMorph", () => ({
  recordThreadMorphOrigin: () => {},
  rowPressOrigin: () => ({}),
}));
vi.mock("../../z0/composer/attachedThreadStore", () => ({
  openThreadPreview: () => {},
  setAttachedThread: () => {},
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => {} }) }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: {} }));
vi.mock("../../state/threads", () => ({
  startOpeningEnvironmentThread: () => {},
  threadEnvironment: {
    pendingSyncAtom: () => ({}),
    visit: {},
    markUnread: {},
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => {} }));
vi.mock("../../state/queries", () => ({ useBranches: () => ({ data: [] }) }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => hoistedPr.current }));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("./use-new-task-project-defaults", () => ({ useNewTaskProjectDefaults: () => ({}) }));
vi.mock("./useThreadWorkspace", () => ({ useCanMoveThreadWorkspace: () => false }));
vi.mock("./CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 14, lineHeight: 20 }),
}));
vi.mock(
  "../../components/ui/AppSymbol",
  async () => await import("../../components/ui/AppSymbol.android"),
);
const menuSeen = vi.hoisted(() => ({ actions: [] as ReadonlyArray<unknown>[] }));
vi.mock("../../components/ui/Menu", async () => {
  const real = await import("../../components/ui/Menu.android");
  return {
    Menu: (props: { actions: ReadonlyArray<unknown> } & Record<string, never>) => {
      menuSeen.actions.push(props.actions);
      return (real.Menu as (p: unknown) => ReactNode)(props);
    },
  };
});
vi.mock(
  "./thread-list-v2-row-appearance",
  async () => await import("./thread-list-v2-row-appearance.android"),
);
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/OverlayPortal", () => ({ OverlayPortal: () => null }));
vi.mock("../../components/ui/MenuPopup", () => ({ MenuPopup: () => null }));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 200, menuItemHeight: 48 }),
}));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../native/window-hinge-context", async () => ({
  WindowHingeContext: (await import("react")).createContext(null),
}));
vi.mock("react-native-keyboard-controller", () => ({ useKeyboardState: () => false }));
vi.mock("../../components/ProjectFavicon", async () => {
  const { host } = hosts;
  return {
    // A favicon is one RN Image (or one SymbolView); model the common remote-image case.
    ProjectFavicon: () => host("Image")({}),
  };
});
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
}));
vi.mock("../../components/ProviderIcon", async () => {
  const { host } = hosts;
  return {
    // Real structure for an SVG brand icon (claude) without a badge: the opacity lives on the
    // Svg root, no wrapper views. components/ProviderIcon.test.tsx pins the real component.
    ProviderInstanceIcon: () => host("RNSVG.Svg")({ children: host("RNSVG.Path")({}) }),
    providerInstanceNameLabel: () => "Claude",
  };
});

const hoistedPr = vi.hoisted(() => ({ current: null as unknown }));

import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  withoutSidebarRowItem,
} from "@t3tools/client-runtime/thread-row-layout";
import { ThreadListV2Row } from "./thread-list-v2-items";
import { createSwipeRowActivation, SwipeRowActivationContext } from "../home/swipe-row-activation";
// @ts-expect-error -- Vite `?raw` import; no ambient module type in this project.
import rnghPatch from "../../../../../patches/react-native-gesture-handler@3.5.0.patch?raw";

function makeThread(overrides: Record<string, unknown> = {}) {
  return {
    id: "thread-1",
    environmentId: "env-1",
    title: "Wire up the thread list",
    branch: "feat/x",
    latestMessageText: "ok",
    archivedAt: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    pendingBackgroundTasks: [],
    issues: [],
    titleRegeneration: null,
    goal: null,
    handoff: null,
    latestRun: null,
    latestTurn: null,
    session: null,
    runtime: null,
    modelSelection: { instanceId: "claude", model: "x" },
    lineage: { relationshipToParent: null },
    ...overrides,
  };
}

const noop = () => {};
function rowProps(thread: unknown, extra: Record<string, unknown> = {}) {
  const rowLayout = withoutSidebarRowItem(
    resolveSidebarRowLayout({}, MOBILE_DEFAULT_STORED_LAYOUT),
    "terminals",
  );
  return {
    thread,
    variant: "card",
    wokeAt: null,
    timeLabel: "2m",
    snoozePresetMinute: undefined,
    resolvedSnoozePresets: undefined,
    project: { title: "proj", faviconPath: null, projectIcon: null, workspaceRoot: "/w" },
    providers: undefined,
    providerInstance: { driverKind: "claude", displayName: "Claude", showBadge: false },
    environmentLabel: null,
    rowLayout,
    fullSwipeWidth: 380,
    onSelectThread: noop,
    onOpenThreadPullRequests: noop,
    onDeleteThread: noop,
    onNewThreadOnBranch: noop,
    onRenameThread: noop,
    onRegenerateThreadTitle: noop,
    onSettleThread: () => Promise.resolve(true),
    onSnoozeThread: noop,
    onUnsnoozeThread: noop,
    onUnsettleThread: noop,
    onArchiveThread: noop,
    onPinThread: noop,
    onUnpinThread: noop,
    onSetThreadAutoSettle: noop,
    settlementSupported: true,
    snoozeSupported: true,
    snoozePresets: [],
    pinningSupported: true,
    autoSettleOptOutSupported: true,
    titleRegenerationSupported: true,
    canOperateThread: true,
    triageOnly: false,
    canShareWithGuest: false,
    canMoveThreads: false,
    onSwipeableWillOpen: noop,
    onSwipeableClose: noop,
    activationKey: "k",
    ...extra,
  } as never;
}

function tally(props: unknown): Record<string, number> {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(<ThreadListV2Row {...(props as ComponentProps<typeof ThreadListV2Row>)} />),
  );
  const counts: Record<string, number> = {};
  for (const el of container.querySelectorAll("[data-host]")) {
    const type = el.getAttribute("data-host")!;
    counts[type] = (counts[type] ?? 0) + 1;
  }
  if (process.env.R13_DUMP) {
    const dump = (el: Element, depth: number): string =>
      `${"  ".repeat(depth)}${el.getAttribute("data-host")}${el.getAttribute("data-testid") ? `#${el.getAttribute("data-testid")}` : ""}\n` +
      [...el.children].map((c) => dump(c, depth + 1)).join("");
    console.log("R13_TREE\n" + [...container.children].map((c) => dump(c, 0)).join(""));
  }
  act(() => root.unmount());
  return counts;
}

const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

const BADGE_THREAD = {
  pinnedAt: "2026-01-01T00:00:00Z",
  pendingBackgroundTasks: [{ kind: "subagent" }, { kind: "subagent" }],
  issues: [{ displayKey: "#12" }],
};
const BADGE_PR = {
  kind: "pr",
  state: "open",
  isDraft: false,
  label: "#42",
  accessibilityLabel: "Pull request 42",
  textClassName: "text-foreground",
  url: "https://example.test/pr/42",
};

// Exact [S] baselines. A change here means the per-row native view count moved: update it
// deliberately and record the delta in the PR description.
const EXPECTED = {
  normal: 36,
  badges: 41,
  slim: 20,
};

describe("ThreadListV2Row host-element count (Android)", () => {
  it("tallies a normal populated row", () => {
    hoistedPr.current = null;
    const counts = tally(rowProps(makeThread()));
    console.log("R13_TALLY normal", JSON.stringify(counts), "total", total(counts));
    expect(total(counts)).toBe(EXPECTED.normal);
  });

  it("tallies a slim (settled/snoozed) row", () => {
    hoistedPr.current = null;
    const counts = tally(rowProps(makeThread(), { variant: "slim" }));
    console.log("R13_TALLY slim", JSON.stringify(counts), "total", total(counts));
    expect(total(counts)).toBe(EXPECTED.slim);
  });

  it("tallies a row with pin, pull request, issue and subagent badges", () => {
    hoistedPr.current = BADGE_PR;
    const counts = tally(rowProps(makeThread(BADGE_THREAD)));
    console.log("R13_TALLY badges", JSON.stringify(counts), "total", total(counts));
    if (EXPECTED.badges !== undefined) expect(total(counts)).toBe(EXPECTED.badges);
    else expect(total(counts)).toBeGreaterThan(EXPECTED.normal);
  });
});

describe("RNGH patch drift guard", () => {
  it("keeps the unpatched left wrapper the tally mock models", () => {
    // If the RNGH left-wrapper diet patch lands, update the mock and the EXPECTED tallies.
    expect(rnghPatch).not.toContain("renderLeftActions == null");
  });
});

describe("ThreadListV2Row dormant menu gating (R57 L2)", () => {
  const renderWith = (activeKeys: string[]) => {
    const activation = createSwipeRowActivation();
    activation.activate(activeKeys);
    menuSeen.actions.length = 0;
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() =>
      root.render(
        <SwipeRowActivationContext value={activation}>
          <ThreadListV2Row
            {...(rowProps(makeThread()) as ComponentProps<typeof ThreadListV2Row>)}
          />
        </SwipeRowActivationContext>,
      ),
    );
    const seen = [...menuSeen.actions];
    act(() => root.unmount());
    return seen;
  };

  it("builds no menu actions while the row is dormant (mid-scroll)", () => {
    hoistedPr.current = null;
    const seen = renderWith([]);
    expect(seen.length).toBeGreaterThan(0);
    for (const actions of seen) expect(actions).toHaveLength(0);
  });

  it("builds the full menu once the row is active", () => {
    hoistedPr.current = null;
    const seen = renderWith(["k"]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((actions) => actions.length > 0)).toBe(true);
  });
});
