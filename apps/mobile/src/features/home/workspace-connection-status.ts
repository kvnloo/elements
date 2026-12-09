import { msg, plural, part } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { runtimeConnectionErrorText } from "../connection/environmentStatusText";
import type { WorkspaceState } from "../../state/workspaceModel";

export interface WorkspaceConnectionStatusPresentation {
  readonly label: string;
  readonly showsProgress: boolean;
}

/** How long after the JS bundle starts a routine connect/sync status stays hidden. */
export const COLD_LAUNCH_STATUS_QUIET_MS = 3_000;

/**
 * When a status that began at `sinceMs` becomes visible. Offline and failures show after the
 * normal delay. A routine reconnect or first sync that begins during launch waits for the quiet
 * window, so its header swap, spinner and fade do not land in the launch settle; one that is
 * still running when the window ends shows at once.
 */
export function workspaceConnectionStatusShowAt(input: {
  readonly sinceMs: number;
  readonly delayMs: number;
  readonly launchedAtMs: number;
  readonly state: WorkspaceState;
}): number {
  const afterDelay = input.sinceMs + input.delayMs;
  const { state } = input;
  const needsAttention =
    state.networkStatus === "offline" ||
    state.connectionError !== null ||
    state.shellSnapshotError !== null;
  return needsAttention
    ? afterDelay
    : Math.max(afterDelay, input.launchedAtMs + COLD_LAUNCH_STATUS_QUIET_MS);
}

function shouldShowWorkspaceConnectionStatus(state: WorkspaceState): boolean {
  if (state.networkStatus === "offline") return true;
  if (state.hasReadyEnvironment) return state.hasSyncingConnectedEnvironment;
  return (
    state.connectionError !== null ||
    state.hasConnectingEnvironment ||
    state.hasPendingShellSnapshot ||
    (state.hasLoadedShellSnapshot && !state.hasReadyEnvironment)
  );
}

function workspaceConnectionStatusLabel(state: WorkspaceState, resolve: MessageResolver): string {
  if (state.networkStatus === "offline") return resolve(msg("You are offline"));
  if (state.hasReadyEnvironment && state.hasSyncingConnectedEnvironment) {
    return state.hasLoadedShellSnapshot
      ? resolve(msg("Syncing threads..."))
      : resolve(msg("Loading threads..."));
  }
  if (state.connectingEnvironments.length === 1) {
    return resolve(
      msg`Reconnecting to ${{ environment: state.connectingEnvironments[0]!.environmentLabel }}`,
    );
  }
  if (state.connectingEnvironments.length > 1) {
    return resolve(
      msg`${plural(
        { count: state.connectingEnvironments.length },
        {
          one: part`Reconnecting ${{ count: state.connectingEnvironments.length }} environment`,
          other: part`Reconnecting ${{ count: state.connectingEnvironments.length }} environments`,
        },
      )}`,
    );
  }
  const connectionError = runtimeConnectionErrorText(state, resolve);
  if (connectionError !== null) return connectionError;
  if (state.hasPendingShellSnapshot) {
    return state.hasLoadedShellSnapshot
      ? resolve(msg("Syncing threads..."))
      : resolve(msg("Loading threads..."));
  }
  return resolve(msg("Not connected"));
}

export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  resolve: MessageResolver = m,
): WorkspaceConnectionStatusPresentation | null {
  if (!shouldShowWorkspaceConnectionStatus(state)) return null;
  return {
    label: workspaceConnectionStatusLabel(state, resolve),
    showsProgress:
      state.networkStatus !== "offline" &&
      (state.hasReadyEnvironment || state.connectionError === null) &&
      (state.connectingEnvironments.length > 0 || state.hasPendingShellSnapshot),
  };
}
