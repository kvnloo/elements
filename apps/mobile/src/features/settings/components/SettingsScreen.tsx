import { useRoute } from "@react-navigation/native";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { AppBar } from "../../../components/ui/AppBar";
import { ScreenContent as SettingsScreenContent } from "../../../components/ui/ScreenContent";
import { useWorkspaceTabControls } from "../../layout/workspace/WorkspaceTabsContext";
import { useDeviceType } from "../../../native/native-layout-metrics";
import { useAdaptiveWorkspaceLayout } from "../../layout/adaptive-workspace-context";
import { useCompactWorkspaceTabs } from "../../layout/workspace/useSystemWorkspaceTabBar";
import { useSettingsPageBack } from "../useSettingsPageBack";
import { getMobileThemeRuntimeVariables } from "../../../lib/mobileThemeVariables";
import { flattenThemeColor } from "../../../lib/mobileTheme";
import { Z0LIVE_ENABLED } from "../../../z0/flag";
import { colorWithAlphaHex } from "../../../z0/glass/windowGlass";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import {
  ScreenScrollViewBottomInset,
  ScreenScrollViewSurface,
} from "../../../components/ui/ScreenScrollView";

export { SettingsScreenContent };

export function SettingsScreen(
  props: Pick<
    AppBarProps,
    "title" | "actions" | "refresh" | "trailing" | "search" | "menus" | "guardBack"
  > & {
    readonly children: ReactNode;
    readonly workspaceRoot?: boolean;
  },
) {
  const route = useRoute();
  const workspace = useWorkspaceTabControls();
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const back = useSettingsPageBack();
  const cover = deviceType === "duo-folded";
  // In the Z0 shell Settings opens from the top bar rather than a bottom tab, so keep Back visible.
  const z0ShellCompact = Z0LIVE_ENABLED && Platform.OS === "android" && !layout.usesSplitView;
  // Opened as a workspace tab, the Settings list has nothing to go back to.
  const workspaceRoot =
    Boolean(props.workspaceRoot) ||
    (!z0ShellCompact && workspace !== null && route.name === "Settings");

  // Glass clears the page surface, so a pushed Settings route would show the screen beneath it
  // through its text. Back pushed pages with the flattened glass/theme surface so Settings matches
  // the Home wallpaper tone instead of dropping to pure black.
  const { windowGlass, glassRootColor, themeId, themeAppearance } = useAppearancePreferences();
  const baseScreen = getMobileThemeRuntimeVariables(themeId, themeAppearance, Platform.OS)[
    "--color-screen"
  ];
  const fallbackGround = themeAppearance === "dark" ? "#1a1c19" : "#eceae3";
  const resolvedBacking = flattenThemeColor(glassRootColor ?? baseScreen, fallbackGround);
  const pushedGlassBacking =
    windowGlass !== "off" && !workspaceRoot && !cover
      ? colorWithAlphaHex(resolvedBacking, 0.94)
      : undefined;

  const surfaceClassName = Z0LIVE_ENABLED || workspaceRoot || cover ? "bg-screen" : "bg-sheet";

  return (
    <View
      collapsable={false}
      className={`flex-1 ${surfaceClassName}`}
      style={pushedGlassBacking === undefined ? undefined : { backgroundColor: pushedGlassBacking }}
    >
      <AppBar
        title={props.title}
        actions={props.actions}
        refresh={props.refresh}
        search={props.search}
        trailing={props.trailing}
        menus={props.menus}
        onBack={workspaceRoot ? undefined : back}
        guardBack={props.guardBack}
        hideBottomBorder
      />
      <ScreenScrollViewBottomInset value={deviceType === "pad" || compactTabs ? 80 : 0}>
        <ScreenScrollViewSurface value={surfaceClassName}>
          <SettingsScreenContent>{props.children}</SettingsScreenContent>
        </ScreenScrollViewSurface>
      </ScreenScrollViewBottomInset>
    </View>
  );
}
