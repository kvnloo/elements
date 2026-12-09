import { describe, expect, it } from "vite-plus/test";

import type { WorkspaceState } from "../../state/workspaceModel";
import {
  COLD_LAUNCH_STATUS_QUIET_MS,
  workspaceConnectionStatusPresentation,
  workspaceConnectionStatusShowAt,
} from "./workspace-connection-status";

function workspaceState(overrides: Partial<WorkspaceState> = {}): WorkspaceState {
  return {
    isLoadingConnections: false,
    hasConnections: true,
    hasLoadedShellSnapshot: true,
    hasPendingShellSnapshot: false,
    hasSyncingConnectedEnvironment: false,
    hasReadyEnvironment: true,
    hasConnectingEnvironment: false,
    connectingEnvironments: [],
    connectionState: "connected",
    connectionError: null,
    shellSnapshotError: null,
    networkStatus: "online",
    ...overrides,
  };
}

describe("workspace connection status", () => {
  it.each([
    ["reconnecting", "Could not reach sleeping laptop"],
    ["error", "Could not reach sleeping laptop"],
  ] as const)(
    "keeps the brand while a secondary environment is %s (%s)",
    (connectionState, connectionError) => {
      const state = workspaceState({
        hasConnectingEnvironment: connectionState !== "error",
        hasPendingShellSnapshot: true,
        connectionError,
        connectingEnvironments:
          connectionState === "error"
            ? []
            : [
                {
                  environmentId: "environment-2" as never,
                  environmentLabel: "Sleeping laptop",
                  displayUrl: "",
                  isRelayManaged: false,
                  isEnabled: true,
                  connectionState,
                  connectionError,
                  connectionErrorTraceId: null,
                },
              ],
      });

      expect(workspaceConnectionStatusPresentation(state)).toBeNull();
    },
  );

  it("shows connected shell catch-up even while a secondary environment is unreachable", () => {
    const state = workspaceState({
      hasSyncingConnectedEnvironment: true,
      hasPendingShellSnapshot: true,
      hasConnectingEnvironment: true,
      connectionError: "Could not reach sleeping laptop",
      connectingEnvironments: [
        {
          environmentId: "environment-2" as never,
          environmentLabel: "Sleeping laptop",
          displayUrl: "",
          isRelayManaged: false,
          isEnabled: true,
          connectionState: "reconnecting",
          connectionError: "Could not reach sleeping laptop",
          connectionErrorTraceId: null,
        },
      ],
    });

    expect(workspaceConnectionStatusPresentation(state)).toEqual({
      label: "Syncing threads...",
      showsProgress: true,
    });
  });
});

describe("workspaceConnectionStatusShowAt", () => {
  const base = { sinceMs: 10_100, delayMs: 800, launchedAtMs: 10_000 };

  it("holds a routine sync until the cold-launch quiet window ends", () => {
    expect(
      workspaceConnectionStatusShowAt({
        ...base,
        state: workspaceState({ hasPendingShellSnapshot: true }),
      }),
    ).toBe(10_000 + COLD_LAUNCH_STATUS_QUIET_MS);
  });

  it("shows a routine sync after the normal delay once past the quiet window", () => {
    expect(
      workspaceConnectionStatusShowAt({
        ...base,
        sinceMs: 20_000,
        state: workspaceState({ hasPendingShellSnapshot: true }),
      }),
    ).toBe(20_800);
  });

  it.each([
    ["offline", { networkStatus: "offline" as const }],
    ["connection error", { connectionError: "refused" }],
    ["snapshot error", { shellSnapshotError: "boom" }],
  ])("never delays %s past the normal delay", (_name, overrides) => {
    expect(workspaceConnectionStatusShowAt({ ...base, state: workspaceState(overrides) })).toBe(
      10_900,
    );
  });
});
