import { afterEach, describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";

import {
  composerTextToSearchQuery,
  countActiveHomeFilters,
  getHomeExtraFilters,
  harnessDisplayLabel,
  matchesThreadExtraFilters,
  normalizeHarnessId,
  resetHomeExtraFilters,
  setHomeBotFilter,
  setHomeHarnessFilter,
  setHomeSearchQuery,
  setHomeStatusFilter,
} from "./homeFilterStore";

function mockThread(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-studio"),
    id: ThreadId.make("thread-1"),
    projectId: ProjectId.make("proj-home"),
    title: "Test thread",
    providerInstanceId: ProviderInstanceId.make("claude-ultra"),
    modelSelection: {
      provider: "claudeAgent",
      instanceId: ProviderInstanceId.make("claude-ultra"),
      model: "claude-sonnet-4-6",
    } as EnvironmentThreadShell["modelSelection"],
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make("thread-1"),
    } as EnvironmentThreadShell["lineage"],
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: {
      status: "idle",
      providerInstanceId: ProviderInstanceId.make("claude-ultra"),
    } as EnvironmentThreadShell["runtime"],
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T01:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  };
}

afterEach(() => {
  resetHomeExtraFilters();
});

describe("homeFilterStore", () => {
  it("normalizes harness aliases and labels cleanly", () => {
    expect(normalizeHarnessId("claudeAgent")).toBe("claude");
    expect(normalizeHarnessId("agy")).toBe("antigravity");
    expect(normalizeHarnessId("hermes")).toBe("hermes");
    expect(harnessDisplayLabel("claudeAgent")).toBe("Claude");
    expect(harnessDisplayLabel("hermes")).toBe("Hermes");
    expect(harnessDisplayLabel("antigravity")).toBe("Antigravity");
  });

  it("sets bot filter with implicit hermes harness and clears bot on non-hermes harness", () => {
    setHomeBotFilter("tek");
    expect(getHomeExtraFilters()).toMatchObject({ bot: "tek", harness: "hermes" });
    setHomeHarnessFilter("claude");
    expect(getHomeExtraFilters()).toMatchObject({ bot: null, harness: "claude" });
  });

  it("filters threads by harness and status accurately", () => {
    const claudeWorking = mockThread({
      runtime: {
        status: "running",
        providerInstanceId: ProviderInstanceId.make("claude-ultra"),
      } as EnvironmentThreadShell["runtime"],
    });
    const hermesNeedsYou = mockThread({
      id: ThreadId.make("thread-2"),
      providerInstanceId: ProviderInstanceId.make("hermes-tek"),
      modelSelection: {
        provider: "hermes",
        instanceId: ProviderInstanceId.make("hermes-tek"),
        model: "hermes",
      } as EnvironmentThreadShell["modelSelection"],
      hasPendingApprovals: true,
    });

    expect(
      matchesThreadExtraFilters(claudeWorking, { harness: "claude", bot: null, status: "working" }),
    ).toBe(true);
    expect(
      matchesThreadExtraFilters(claudeWorking, { harness: "hermes", bot: null, status: "all" }),
    ).toBe(false);
    expect(
      matchesThreadExtraFilters(hermesNeedsYou, {
        harness: "hermes",
        bot: "tek",
        status: "needs_you",
      }),
    ).toBe(true);
    expect(
      matchesThreadExtraFilters(hermesNeedsYou, {
        harness: "hermes",
        bot: "poteto",
        status: "all",
      }),
    ).toBe(false);
  });

  it("treats plain text as live search query and ignores slash/shell/mention triggers", () => {
    expect(composerTextToSearchQuery("hermes")).toBe("hermes");
    expect(composerTextToSearchQuery("  boat dev  ")).toBe("boat dev");
    expect(composerTextToSearchQuery("/glass blurry")).toBe("");
    expect(composerTextToSearchQuery("$zsh ls")).toBe("");
    expect(composerTextToSearchQuery("@home")).toBe("");
    setHomeSearchQuery("hermes");
    setHomeStatusFilter("working");
    expect(
      countActiveHomeFilters({
        selectedEnvironmentId: EnvironmentId.make("env-studio"),
        selectedProjectKey: null,
        harness: "hermes",
        bot: "tek",
        status: "working",
      }),
    ).toBe(4);
  });
});
