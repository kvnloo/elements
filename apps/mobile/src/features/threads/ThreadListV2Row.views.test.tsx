import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { host, passthrough, noop, renders } = await vi.hoisted(async () => {
  const { createElement, Fragment } = await import("react");
  type Kids = { children?: unknown };
  return {
    host: (name: string) =>
      function Host({ children }: Kids) {
        return createElement("div", { "data-host": name }, children as never);
      },
    passthrough: ({ children }: Kids) => createElement(Fragment, null, children as never),
    noop: () => undefined,
    renders: { count: 0 },
  };
});

// Every mocked native host renders one data-host element, so counting them counts native views.
vi.mock("react-native", () => ({
  View: host("View"),
  Pressable: host("Pressable"),
  Text: host("Text"),
  Platform: { OS: "android", select: (o: Record<string, unknown>) => o.android ?? o.default },
  useWindowDimensions: () => ({ width: 400, height: 800, fontScale: 1, scale: 3 }),
}));
vi.mock("react-native-svg", () => ({
  Svg: host("Svg"),
  Path: host("Path"),
  Defs: host("Defs"),
  LinearGradient: host("LinearGradient"),
  Stop: host("Stop"),
}));
vi.mock("expo-image", () => ({ Image: host("Image") }));
vi.mock("gt-react-native", () => {
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) =>
    String.raw({ raw: strings }, ...values);
  const gt = (first: unknown, ...rest: unknown[]) =>
    Array.isArray(first) ? tag(first as unknown as TemplateStringsArray, ...rest) : tag;
  return {
    msg: () => tag,
    T: passthrough,
    useGT: () => gt,
    useMessages: () => (message: unknown) => String(message),
    plural: () => "",
    part: () => "",
  };
});
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => false }));
// useNavigation runs once per ThreadListV2RowBody render, so its call count is the row render count.
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => {
    renders.count += 1;
    return {};
  },
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-haptics", () => ({}));
vi.mock("@react-native-menu/menu", () => ({}));
vi.mock("../../components/ui/AppText", () => ({ AppText: host("Text") }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: host("Symbol") }));
vi.mock("../../components/ui/Menu", () => ({ Menu: passthrough }));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/RowPressable", () => ({ RowPressable: host("Pressable") }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: host("Symbol"),
}));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: host("Image") }));
// The Android appearance module: its dividers are off, which is what Rank 4 (no outer View) relies on.
vi.mock("./thread-list-v2-row-appearance", () => import("./thread-list-v2-row-appearance.android"));
vi.mock("./CustomSnoozeSheet", () => ({ CustomSnoozeSheet: () => null }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({ fontSize: 14, lineHeight: 20 }),
}));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => "dark" }));
vi.mock("../../lib/clock", () => ({ useNowAfter: () => 0 }));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => false }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: noop }));
vi.mock("../../lib/copyThreadReference", () => ({ copyThreadReference: noop }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: {} }));
vi.mock("../../state/threads", () => ({
  startOpeningEnvironmentThread: noop,
  threadEnvironment: { pendingSyncAtom: () => ({}), visit: {}, markUnread: {} },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => noop }));
vi.mock("../../state/queries", () => ({ useBranches: () => ({}) }));
vi.mock("../../state/use-thread-pr", () => ({ useThreadPr: () => null }));
vi.mock("../../state/use-pending-new-tasks", () => ({}));
vi.mock("./use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("./use-new-task-project-defaults", () => ({ useNewTaskProjectDefaults: () => ({}) }));
vi.mock("./useThreadWorkspace", () => ({ useCanMoveThreadWorkspace: () => false }));
vi.mock("./turnThreadIntoProject", () => ({
  canTurnThreadIntoProject: () => false,
  turnThreadIntoProject: noop,
}));
vi.mock("./ThreadHostPressureIcon", () => ({
  ThreadHostPressureIcon: () => null,
  showThreadHostPressureNote: noop,
  useThreadHostPressureNote: () => null,
}));
vi.mock("./queued-message-icon", () => ({ QueuedMessageIcon: host("Symbol") }));
vi.mock("./thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("../home/swipe-row-activation", () => ({ useSwipeRowDormant: () => false }));
vi.mock("../home/thread-swipe-actions", () => ({ ThreadSwipeable: passthrough }));
vi.mock("../home/threadArchive", () => ({ threadCanArchive: () => true }));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: host("Symbol") }));
vi.mock("../../z0/flag", () => ({ Z0LIVE_ENABLED: false }));
vi.mock("../../z0/swipe/swipeReceipt", () => ({
  rememberSnoozePreset: noop,
  pickSnoozePreset: noop,
  showReceipt: noop,
}));
vi.mock("../../z0/swipe/swipeMode", () => ({ useRowSwipeMode: () => "detents" }));
vi.mock("../../z0/swipe/ThreadCardSwipe", () => ({ ThreadCardSwipe: passthrough }));
vi.mock("../../z0/gestures/useRowPressWheel", () => ({
  useRowPressWheel: () => ({ gesture: null, wheel: null }),
}));
vi.mock("../../z0/motion/threadWindowMorph", () => ({
  recordThreadMorphOrigin: noop,
  rowPressOrigin: noop,
}));
vi.mock("../../z0/composer/attachedThreadStore", () => ({
  openThreadPreview: noop,
  setAttachedThread: noop,
}));

import { ThreadListV2Row, ThreadRowLines, ThreadRowStatus } from "./thread-list-v2-items";

let container: HTMLElement | null = null;
afterEach(() => {
  container?.remove();
  container = null;
});

const thread = {
  id: "t1",
  environmentId: "e1",
  title: "Fix the flaky swipe start",
  archivedAt: null,
  latestMessageText: "ok",
  latestUserMessageAt: "2026-12-16T00:00:00.000Z",
  modelSelection: { instanceId: "claude", model: "x" },
  runtime: null,
  latestRun: null,
  goal: null,
  handoff: null,
  titleRegeneration: null,
  lineage: { relationshipToParent: null },
  session: null,
  pendingBackgroundTasks: [],
  pendingApprovals: [],
  pendingUserInputs: [],
} as never;

const rowLayout = {
  top: [
    { id: "title", key: "title" },
    { id: "time", key: "time" },
  ],
  middle: [],
  bottom: [{ id: "agents", key: "agents" }],
  keepLines: [],
} as never;

function row(overrides: Record<string, unknown> = {}) {
  return (
    <ThreadListV2Row
      {...({
        thread,
        variant: "card",
        wokeAt: null,
        timeLabel: "2m",
        snoozePresetMinute: undefined,
        resolvedSnoozePresets: undefined,
        project: null,
        providers: undefined,
        providerInstance: {
          driverKind: "claudeAgent",
          displayName: "Claude",
          showBadge: false,
          accentColor: undefined,
        },
        environmentLabel: null,
        rowLayout,
        onSelectThread: noop,
        onOpenThreadPullRequests: noop,
        onDeleteThread: noop,
        onNewThreadOnBranch: noop,
        onRenameThread: noop,
        onRegenerateThreadTitle: noop,
        onSettleThread: async () => true,
        onSnoozeThread: noop,
        onUnsnoozeThread: noop,
        onUnsettleThread: noop,
        onArchiveThread: noop,
        onPinThread: noop,
        onUnpinThread: noop,
        onSetThreadAutoSettle: noop,
        settlementSupported: false,
        snoozeSupported: false,
        snoozePresets: undefined,
        pinningSupported: false,
        autoSettleOptOutSupported: false,
        titleRegenerationSupported: false,
        canOperateThread: true,
        triageOnly: false,
        canShareWithGuest: false,
        canMoveThreads: false,
        onSwipeableWillOpen: noop,
        onSwipeableClose: noop,
        ...overrides,
      } as unknown as ComponentProps<typeof ThreadListV2Row>)}
    />
  );
}

function hostCount(node: ReactNode): number {
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  act(() => root.render(node));
  const count = container.querySelectorAll("[data-host]").length;
  act(() => root.unmount());
  return count;
}

const content = {
  environmentId: "e1",
  title: "Fix the flaky swipe start",
  titleClassName: "text-base",
  description: null,
  project: { title: "elements", faviconPath: null, projectIcon: null, workspaceRoot: "/w" },
  branch: null,
  issues: undefined,
  pr: null,
  environmentLabel: "studio",
  agents: {
    instance: { driverKind: "claudeAgent", displayName: "Claude", showBadge: false },
    iconUrl: null,
    nameLabel: null,
  },
  subagents: 0,
  timeLabel: "2m",
  metrics: {
    titleLineHeight: 20,
    metadataLineHeight: 16,
    projectIconSize: 16,
    machineIconSize: 12,
    onTitleTextLayout: undefined,
  },
  tone: { text: "t", icon: "i", mutedIcon: "m", time: "tm", providerSurfaceColor: undefined },
} as never;

const lines = (layout: Record<string, unknown>) =>
  ({ top: [], middle: [], bottom: [], keepLines: [], ...layout }) as never;
const tok = (id: string) => ({ id, key: id });

describe("ThreadRowLines host-view ceilings (Android: no per-token wrapper Views)", () => {
  it("top / bottom: title + time over agents", () => {
    const layout = lines({ top: [tok("title"), tok("time")], bottom: [tok("agents")] });
    // top line + bottom line + title Text + agents View/Svg/Path + trailing View + time Text
    expect(hostCount(<ThreadRowLines content={content} layout={layout} />)).toBeLessThanOrEqual(7);
  });

  it("top / middle / bottom: icon, title, project, environment, agents", () => {
    const layout = lines({
      top: [tok("projectIcon"), tok("title"), tok("time")],
      middle: [tok("projectName"), tok("environment")],
      bottom: [tok("agents")],
    });
    expect(hostCount(<ThreadRowLines content={content} layout={layout} />)).toBeLessThanOrEqual(13);
  });

  it("belowTitle: only the title line gains one column wrapper plus the block", () => {
    const layout = lines({ top: [tok("title"), tok("time")], bottom: [tok("agents")] });
    const plain = hostCount(<ThreadRowLines content={content} layout={layout} />);
    const below = hostCount(
      <ThreadRowLines content={content} layout={layout} belowTitle={<span />} />,
    );
    expect(below - plain).toBe(2);
  });

  it("error row: the error Text replaces the line's text items", () => {
    const layout = lines({ top: [tok("title"), tok("time")], bottom: [tok("agents")] });
    const error = { text: "boom", className: "text-danger-foreground" };
    expect(
      hostCount(<ThreadRowLines content={content} layout={layout} error={error} />),
    ).toBeLessThanOrEqual(9);
  });

  it("woke status: keeps its own Pressable root and adds Symbol + Text", () => {
    const layout = lines({ top: [tok("title"), tok("time")], bottom: [tok("agents")] });
    const status = (
      <ThreadRowStatus
        environmentId={"e1" as never}
        selected={false}
        value={{ kind: "woke", onDismiss: noop } as never}
      />
    );
    const plain = hostCount(<ThreadRowLines content={content} layout={layout} />);
    // Pressable + Symbol + Text replace the time Text in the trailing slot.
    expect(
      hostCount(<ThreadRowLines content={content} layout={layout} status={status} />) - plain,
    ).toBe(2);
  });
});

describe("ThreadListV2Row host views", () => {
  it("renders a one-agent card row in 12 native views (was 15 on the Android appearance: -1 outer View, -2 token wrappers)", () => {
    expect(hostCount(row())).toBe(12);
  });

  it("renders a recycled row once when thread.id changes (no setState-during-render)", () => {
    container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    act(() => root.render(row()));
    renders.count = 0;
    act(() => root.render(row({ thread: { ...(thread as object), id: "t2" } })));
    expect(renders.count).toBe(1);
    act(() => root.unmount());
  });
});
