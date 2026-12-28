import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type ThreadIntelTopicInsightsResult,
} from "@t3tools/contracts";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { StrictMode, useEffect, useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { DEFAULT_LOCALE } from "../../i18n/locales";
import { act, render } from "../../../test/render";

interface RunInsightsCall {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly topic: string;
    readonly lens: string;
    readonly includeSettled?: boolean;
    readonly includeArchived?: boolean;
    readonly projectIds?: ReadonlyArray<ProjectId>;
    readonly includeThreadIds?: ReadonlyArray<ThreadId>;
    readonly excludeThreadIds?: ReadonlyArray<ThreadId>;
  };
}

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let canRunInsights = true;
  let primaryEnvironmentId: EnvironmentId | null = null;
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
    get primaryEnvironmentId() {
      return primaryEnvironmentId;
    },
    set primaryEnvironmentId(next: EnvironmentId | null) {
      primaryEnvironmentId = next;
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

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useRouter: () => ({ navigate: vi.fn() }),
  };
});

vi.mock("~/hooks/useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copyToClipboard: vi.fn() }),
}));

vi.mock("~/hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    defaultProjectRef: null,
    handleNewThread: vi.fn(),
  }),
}));

vi.mock("~/hooks/useThreadActions", () => ({
  useThreadActions: () => ({
    pinThread: vi.fn(),
    settleThread: vi.fn(),
  }),
}));

vi.mock("~/state/environments", () => ({
  usePrimaryEnvironmentId: () => mocks.primaryEnvironmentId,
}));

vi.mock("~/state/server", () => ({
  serverEnvironment: {
    threadIntelTopicInsights: {
      permissionAtom: () => ({}),
    },
  },
}));

vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: () => async (arg: RunInsightsCall) => {
    mocks.runInsightsCalls.push(arg);
    return { _tag: "Success", value: mocks.nextInsightsResult };
  },
}));

import { TopicInsightsDialogHost } from "./TopicInsightsDialog";
import { closeTopicInsightsDialog, openTopicInsightsDialog } from "./threadIntelDialogState";

function makeSampleResult(): ThreadIntelTopicInsightsResult {
  return {
    topic: "voice",
    lens: "pm_overview",
    mode: "llm",
    modelLabel: "gpt-5.4-mini",
    generatedAt: "2026-06-02T00:00:00.000Z",
    durationMs: 120,
    totalThreadsScanned: 1,
    executiveSummary: "Web summary",
    healthSignal: "on_track",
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
    ],
    diamonds: [],
    consolidations: [],
    priorities: [],
    decisionsNeeded: [],
    masterBriefPrompt: "Master brief",
    fallbackReason: null,
  };
}

function setup() {
  mocks.canRunInsights = true;
  mocks.primaryEnvironmentId = EnvironmentId.make("env-1");
  mocks.runInsightsCalls = [];
  mocks.nextInsightsResult = makeSampleResult();
  closeTopicInsightsDialog();
  return {
    [Symbol.dispose]() {
      closeTopicInsightsDialog();
    },
  };
}

async function flushMicrotasks() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  });
}

describe("TopicInsightsDialogHost", () => {
  it("auto-starts exactly once under React StrictMode (Probe 2G)", async () => {
    using _reset = setup();
    await getTranslationsSnapshot(DEFAULT_LOCALE);
    openTopicInsightsDialog({ topic: "voice", environmentId: EnvironmentId.make("env-1") });

    await using _screen = await render(
      <StrictMode>
        <GTProvider locale={DEFAULT_LOCALE}>
          <TopicInsightsDialogHost />
        </GTProvider>
      </StrictMode>,
      { router: false, locale: false },
    );
    await flushMicrotasks();

    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("clears the loading state if permission revokes before the auto-start microtask runs", async () => {
    using _reset = setup();
    await getTranslationsSnapshot(DEFAULT_LOCALE);

    function RevokeOnCommit() {
      useEffect(() => {
        mocks.canRunInsights = false;
      }, []);
      return null;
    }

    openTopicInsightsDialog({ topic: "voice", environmentId: EnvironmentId.make("env-1") });

    await using _screen = await render(
      <GTProvider locale={DEFAULT_LOCALE}>
        <TopicInsightsDialogHost />
        <RevokeOnCommit />
      </GTProvider>,
      { router: false, locale: false },
    );
    await flushMicrotasks();

    expect(mocks.runInsightsCalls).toHaveLength(0);
    expect(document.body.textContent ?? "").not.toContain("Synthesizing…");

    // Re-granting permission afterwards still auto-starts cleanly once.
    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flushMicrotasks();

    expect(mocks.runInsightsCalls).toHaveLength(1);
  });

  it("suppresses pending auto-start when a manual click fires before the microtask drains (B1-web)", async () => {
    using _reset = setup();
    await getTranslationsSnapshot(DEFAULT_LOCALE);
    mocks.canRunInsights = false;

    function ClickDiamondsOnGrant() {
      const granted = useSyncExternalStore(
        mocks.subscribeCanRunInsights,
        () => mocks.canRunInsights,
        () => mocks.canRunInsights,
      );
      useEffect(() => {
        if (!granted) return;
        const diamondsBtn = Array.from(document.body.querySelectorAll("button")).find(
          (button) => button.textContent?.trim() === "Diamonds",
        );
        diamondsBtn?.click();
      }, [granted]);
      return null;
    }

    openTopicInsightsDialog({ topic: "voice", environmentId: EnvironmentId.make("env-1") });

    await using _screen = await render(
      <GTProvider locale={DEFAULT_LOCALE}>
        <TopicInsightsDialogHost />
        <ClickDiamondsOnGrant />
      </GTProvider>,
      { router: false, locale: false },
    );
    await flushMicrotasks();
    expect(mocks.runInsightsCalls).toHaveLength(0);

    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flushMicrotasks();

    expect(mocks.runInsightsCalls.map((call) => call.input.lens)).toEqual(["diamonds"]);
  });

  it("honors lens and filter edits made before permission hydrates (B2-web)", async () => {
    using _reset = setup();
    await getTranslationsSnapshot(DEFAULT_LOCALE);
    mocks.canRunInsights = false;
    openTopicInsightsDialog({ topic: "voice", environmentId: EnvironmentId.make("env-1") });

    await using _screen = await render(
      <GTProvider locale={DEFAULT_LOCALE}>
        <TopicInsightsDialogHost />
      </GTProvider>,
      { router: false, locale: false },
    );
    await flushMicrotasks();
    expect(mocks.runInsightsCalls).toHaveLength(0);

    const diamondsBtn = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Diamonds",
    );
    expect(diamondsBtn).toBeTruthy();
    await act(async () => {
      diamondsBtn!.click();
    });

    const settledLabel = Array.from(document.body.querySelectorAll("label")).find(
      (label) => label.textContent?.trim() === "Settled",
    );
    const archivedLabel = Array.from(document.body.querySelectorAll("label")).find(
      (label) => label.textContent?.trim() === "Archived",
    );
    expect(settledLabel).toBeTruthy();
    expect(archivedLabel).toBeTruthy();
    await act(async () => {
      settledLabel!.click();
      archivedLabel!.click();
    });
    expect(mocks.runInsightsCalls).toHaveLength(0);

    await act(async () => {
      mocks.canRunInsights = true;
    });
    await flushMicrotasks();

    expect(mocks.runInsightsCalls).toHaveLength(1);
    expect(mocks.runInsightsCalls[0]!.input).toMatchObject({
      topic: "voice",
      lens: "diamonds",
      includeSettled: false,
      includeArchived: true,
    });
  });
});
