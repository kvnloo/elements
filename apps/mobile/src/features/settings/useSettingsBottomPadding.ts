import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";

/**
 * Bottom padding for a pushed Settings page's scroll content: the safe area plus breathing room,
 * and never less than the workspace's clearance so the last rows stay clear of the floating tab bar.
 */
export function useSettingsBottomPadding(): number {
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabControls();
  return Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0);
}
