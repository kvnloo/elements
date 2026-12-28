import type { ReactNode } from "react";
import { act, StrictMode, useEffect, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";

interface RunInsightsCall {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly topic: string;
    readonly lens: string;
    readonly includeSettled?: boolean;
    readonly projectIds?: ReadonlyArray<ProjectId>;
    readonly includeThreadIds?: ReadonlyArray<ThreadId>;
    readonly excludeThreadIds?: ReadonlyArray<ThreadId>;
  };
}

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let canRunInsights = true;
  return {
    get canRunInsights() {
      return canRunInsights;
    },
    set canRunInsights(next: boolean) {
      canRunInsights = next;
      for (const listener of listeners) listener();
    },
    subscribeCanRunInsights: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    runInsightsCalls: [] as Array<RunInsightsCall>,
    nextInsightsResult: null as ThreadIntelTopicInsightsResult | null,
  };
});

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () =>
    useSyncExternalStore(
      mocks.subscribeCanRunInsights,
      () => mocks.canRunInsights,
      () => mocks.canRunInsights,
    ),
}));

vi.mock("react-native", () => ({
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityRole,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    testID?: string;
  }) => (
    <button
      type="button"
      role={accessibilityRole}
      data-testid={testID}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  TextInput: ({
    value,
    onChangeText,
    onSubmitEditing,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    onSubmitEditing?: () => void;
    placeholder?: string;
  }) => (
    <input
      data-testid="mobile-topic-input"
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(event) => onChangeText?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSubmitEditing?.();
      }}
    />
  ),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="mobile-spinner">LOADING</span>,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => <span />,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {}, themeAppearance: "dark" }),
}));

vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));

vi.mock("../../lib/mobileTheme", () => ({
  flattenThemeColor: () => "#111111",
  themeColorWithAlpha: () => "rgba(0,0,0,0.5)",
  themeColorWithContrast: () => "#ffffff",
}));

vi.mock("../glass/themedOverlay", () => ({
  useOverlayTokens: () => ({
    tint: "#111111",
    rimA: "#333333",
    ink: "#ffffff",
    accent: "#d7b986",
    onAccent: "#000000",
    danger: "#ff0000",
  }),
}));

vi.mock("../gestures/z0Haptics", () => ({
  z0Haptics: { tick: vi.fn(), confirm: vi.fn() },
}));

vi.mock("../../state/server", () => ({
  serverEnvironment: {
    threadIntelTopicInsights: {
      permissionAtom: () => ({}),
    },
  },
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (arg: RunInsightsCall) => {
    mocks.runInsightsCalls.push(arg);
    return { _tag: "Success", value: mocks.nextInsightsResult };
  },
}));

import { Z0TopicInsightsSheet } from "./Z0TopicInsightsSheet";
import { closeMobileTopicInsights, openMobileTopicInsights } from "./mobileThreadIntelStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSampleResult(): ThreadIntelTopicInsightsResult {
  return {
    topic: "voice",
    lens: "pm_overview",
    mode: "llm",
    modelLabel: "gpt-5.4-mini",
    generatedAt: "2026-06-02T00:00:00.000Z",
    durationMs: 120,
    totalThreadsScanned: 2,
    executiveSummary: "Mobile summary",
    healthSignal: "fragmented",
    threads: [
      {
        threadId: ThreadId.make("t-keep"),
        projectId: ProjectId.make("p-1"),
        projectTitle: "elements",
        title: "Keep thread",
        status: "active",
        pinned: false,
        updatedAt: "2026-06-02T00:00:00.000Z",
        branch: null,
        openPrCount: 0,
        mergedPrCount: 0,
        relevance: "core",
        workState: "in_progress",
        oneLineTakeaway: "Keep it",
        recommendedAction: "pin_now",
        recommendedReason: "Core",
      },
      {
        threadId: ThreadId.make("t-drop"),
        projectId: ProjectId.make("p-1"),
        projectTitle: "elements",
        title: "Drop thread",
        status: "active",
        pinned: false,
        updatedAt: "2026-06-01T00:00:00.000Z",
        branch: null,
        openPrCount: 0,
        mergedPrCount: 0,
        relevance: "supporting",
        workState: "done_or_duplicate",
        oneLineTakeaway: "Drop it",
        recommendedAction: "settle",
        recommendedReason: "Duplicate",
      },
    ],
    diamonds: [],
    consolidations: [],
    priorities: [],
    decisionsNeeded: [],
    masterBriefPrompt: "Master brief",
    fallbackReason: null,
  };
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  });
}

describe("Z0TopicInsightsSheet", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.canRunInsights = true;
    mocks.runInsightsCalls = [];
    mocks.nextInsightsResult = makeSampleResult();
    closeMobileTopicInsights();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    closeMobileTopicInsights();
  });

  const renderSheet = async (
    fallbackEnvironmentId: EnvironmentId | null = EnvironmentId.make("env-1"),
  ) => {
    await act(async () => {
      root.render(
        <Z0TopicInsightsSheet
          fallbackEnvironmentId={fallbackEnvironmentId}
          onOpenThread={vi.fn()}
          onPinThread={vi.fn()}
          onSettleThread={vi.fn()}
          onLaunchPromptThread={vi.fn()}
        />,
      );
    });
  };

  it("does not hang in loading spinner when canRunInsights is false on mount", async () => {
    mocks.canRunInsights = false;
    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await renderSheet();
    await flush();

    expect(mocks.runInsightsCalls).toHaveLength(0);
    expect(container.querySelector('[data-testid="mobile-spinner"]')).toBeNull();
  });

  it("auto-starts once when canRunInsights hydrates from false to true after mount", async () => {
    mocks.canRunInsights = false;
    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await renderSheet();
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(0);

    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);

    // Subsequent permission flaps must not trigger a duplicate initial auto-start.
    await act(async () => {
      mocks.canRunInsights = false;
    });
    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("auto-starts once when fallbackEnvironmentId hydrates from null after mount", async () => {
    openMobileTopicInsights({ topic: "voice", environmentId: null });
    await renderSheet(null);
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(0);

    await renderSheet(EnvironmentId.make("env-1"));
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("preserves excludedIds across Settled toggle and clears them on TextInput submit", async () => {
    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await renderSheet();
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);

    const threadsTab = Array.from(container.querySelectorAll("button")).find((button) =>
      /Pool/i.test(button.textContent ?? ""),
    );
    expect(threadsTab).toBeTruthy();
    await act(async () => {
      threadsTab!.click();
    });

    const dropCheckbox = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'),
    ).find((checkbox) => checkbox.parentElement?.textContent?.includes("Drop thread"));
    expect(dropCheckbox).toBeTruthy();
    await act(async () => {
      dropCheckbox!.click();
    });

    const rerunBtn = Array.from(container.querySelectorAll("button")).find((button) =>
      /Re-run/i.test(button.textContent ?? ""),
    );
    expect(rerunBtn).toBeTruthy();
    await act(async () => {
      rerunBtn!.click();
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(2);
    expect(mocks.runInsightsCalls[1]!.input.excludeThreadIds).toContain(ThreadId.make("t-drop"));

    const settledChip = Array.from(container.querySelectorAll("button")).find((button) =>
      /Settled/i.test(button.textContent ?? ""),
    );
    expect(settledChip).toBeTruthy();
    await act(async () => {
      settledChip!.click();
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(3);
    expect(mocks.runInsightsCalls[2]!.input.excludeThreadIds).toContain(ThreadId.make("t-drop"));

    const input = container.querySelector<HTMLInputElement>('[data-testid="mobile-topic-input"]')!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(4);

    const diamondsLens = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Diamonds",
    );
    expect(diamondsLens).toBeTruthy();
    await act(async () => {
      diamondsLens!.click();
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(5);
    expect(mocks.runInsightsCalls[4]!.input.excludeThreadIds).toBeUndefined();
  });

  it("auto-starts exactly once under React StrictMode", async () => {
    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await act(async () => {
      root.render(
        <StrictMode>
          <Z0TopicInsightsSheet
            fallbackEnvironmentId={EnvironmentId.make("env-1")}
            onOpenThread={vi.fn()}
            onPinThread={vi.fn()}
            onSettleThread={vi.fn()}
            onLaunchPromptThread={vi.fn()}
          />
        </StrictMode>,
      );
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("clears the loading spinner if permission revokes before the auto-start microtask runs (Probe 2B-real)", async () => {
    function RevokeOnCommit() {
      useEffect(() => {
        mocks.canRunInsights = false;
      }, []);
      return null;
    }

    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await act(async () => {
      root.render(
        <>
          <Z0TopicInsightsSheet
            fallbackEnvironmentId={EnvironmentId.make("env-1")}
            onOpenThread={vi.fn()}
            onPinThread={vi.fn()}
            onSettleThread={vi.fn()}
            onLaunchPromptThread={vi.fn()}
          />
          <RevokeOnCommit />
        </>,
      );
    });
    await flush();

    expect(mocks.runInsightsCalls).toHaveLength(0);
    expect(container.querySelector('[data-testid="mobile-spinner"]')).toBeNull();

    // Re-granting permission afterwards still auto-starts cleanly once.
    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("suppresses pending auto-start when a manual action fires before the microtask drains (B1-mobile)", async () => {
    function ClickDiamondsOnCommit() {
      useEffect(() => {
        const diamondsLens = Array.from(container.querySelectorAll("button")).find(
          (button) => button.textContent?.trim() === "Diamonds",
        );
        diamondsLens?.click();
      }, []);
      return null;
    }

    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await act(async () => {
      root.render(
        <>
          <Z0TopicInsightsSheet
            fallbackEnvironmentId={EnvironmentId.make("env-1")}
            onOpenThread={vi.fn()}
            onPinThread={vi.fn()}
            onSettleThread={vi.fn()}
            onLaunchPromptThread={vi.fn()}
          />
          <ClickDiamondsOnCommit />
        </>,
      );
    });
    await flush();

    expect(mocks.runInsightsCalls.map((call) => call.input.lens)).toEqual(["diamonds"]);
  });

  it("honors lens, filter, and topic edits made before permission hydrates (B2-mobile)", async () => {
    mocks.canRunInsights = false;
    openMobileTopicInsights({ topic: "voice", environmentId: EnvironmentId.make("env-1") });
    await renderSheet();
    await flush();
    expect(mocks.runInsightsCalls).toHaveLength(0);

    const diamondsLens = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Diamonds",
    );
    expect(diamondsLens).toBeTruthy();
    await act(async () => {
      diamondsLens!.click();
    });

    const settledChip = Array.from(container.querySelectorAll("button")).find((button) =>
      /Settled/i.test(button.textContent ?? ""),
    );
    expect(settledChip).toBeTruthy();
    await act(async () => {
      settledChip!.click();
    });

    const input = container.querySelector<HTMLInputElement>('[data-testid="mobile-topic-input"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(input, "voice v2");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(mocks.runInsightsCalls).toHaveLength(0);

    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flush();

    expect(mocks.runInsightsCalls).toHaveLength(1);
    expect(mocks.runInsightsCalls[0]!.input).toMatchObject({
      topic: "voice v2",
      lens: "diamonds",
      includeSettled: false,
    });
  });
});
