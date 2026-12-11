import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Z0LIVE_ENABLED } from "../../z0/flag";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";

/** Z0 GelNav pill height (56) plus its gap from the screen edge; keep in step with z0/nav/GelNav. */
export const Z0_GEL_NAV_CLEARANCE = 56 + 24;

/**
 * Bottom padding for a pushed Settings page's scroll content: the safe area plus breathing room,
 * and never less than the workspace's clearance so the last rows stay clear of the floating tab bar.
 * Under the Z0 shell the workspace reports only a 24px clearance, below the GelNav pill, so the
 * last row would sit under it (R32 audit P1-3); floor it at the pill's height plus the safe area.
 */
export function settingsBottomPadding(
  insetBottom: number,
  workspaceClearance: number,
  z0Android: boolean,
): number {
  const base = Math.max(Math.max(insetBottom, 18) + 18, workspaceClearance);
  return z0Android ? Math.max(base, insetBottom + Z0_GEL_NAV_CLEARANCE) : base;
}

export function useSettingsBottomPadding(): number {
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  return settingsBottomPadding(
    insets.bottom,
    workspace?.bottomClearance ?? 0,
    Z0LIVE_ENABLED && Platform.OS === "android",
  );
}
