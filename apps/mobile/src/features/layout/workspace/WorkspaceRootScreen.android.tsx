import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { useGT } from "gt-react-native";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { NAVIGATION_TAB_ORDER } from "./navigation-tab-order";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { useMemo, type ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AppBar } from "../../../components/ui/AppBar";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { ListSearchToolbar } from "./ListSearchToolbar.android";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { AndroidWorkspaceNavigation, FloatingWorkspaceTabs } from "./AndroidWorkspaceNavigation";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import {
  WorkspaceAppBarHost,
  WorkspaceAppBarScope,
} from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useVisibleThreadShells } from "../../../state/entities";
import { callState } from "../../../z0/call-controller";
import { ThumbZoneDock } from "../../../z0/dock/ThumbZoneDock";
import { Z0LIVE_ENABLED } from "../../../z0/flag";
import { needsYouEntriesAtom } from "../../../z0/needs-you/needsYouAtom";
import { Z0WorkspaceShell, z0ShellTabs } from "./Z0WorkspaceShell";
import { useHardwareBack } from "../../../lib/backHandler";
import { ReachabilityHeader } from "../../../z0/motion/ReachabilityHeader";
import {
  ReachabilityPullContext,
  useCollapseOnChange,
  useReachabilityCoreState,
} from "../../../z0/motion/reachabilityPull";

const TABS: readonly WorkspaceTab[] = NAVIGATION_TAB_ORDER;

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  const gt = useGT();
  const navigation = useNavigation();
  const callActive = callState.useStore((state) => state.phase !== "idle");
  const needsYouEntries = useAtomValue(needsYouEntriesAtom);
  const visibleThreads = useVisibleThreadShells();
  const activeAgents = useMemo(
    () =>
      visibleThreads.filter((thread) => thread.archivedAt === null && isThreadWorking(thread))
        .length,
    [visibleThreads],
  );
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { layout, startNewTask, workspacePageWidth } = useAdaptiveWorkspaceLayout();
  const controls = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const searchResting = useWorkspaceTabsSelector(
    (state) => state.tabs[state.selectedTab].searchMode === "resting",
  );
  const enabled = useEnabledNavigationTabs();
  const insets = useSafeAreaInsets();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  // Z0LIVE: GelNav + GesturePager replace the bottom bar; split view keeps its own chrome.
  const shellTabs = Z0LIVE_ENABLED && !layout.usesSplitView ? z0ShellTabs(enabled) : null;
  // Each pane gets values for its own tab, so switching tabs leaves every pane's context alone
  // and hidden panes do not re-render.
  const panes = useMemo(() => {
    const paneFor = (paneTab: WorkspaceTab) => {
      const bottomClearance = layout.usesSplitView
        ? controls.bottomClearance
        : shellTabs !== null
          ? 24
          : floatingTabsEnabled
            ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
            : paneTab === "threads"
              ? fabClearance + 16
              : 16;
      return {
        context: { ...controls, bottomClearance },
        insets: layout.usesSplitView
          ? insets
          : shellTabs !== null
            ? { ...insets, bottom: bottomClearance }
            : floatingTabsEnabled
              ? !workspaceUsesColumns(paneTab)
                ? { ...insets, bottom: bottomClearance }
                : insets
              : { ...insets, bottom: 0 },
      };
    };
    return Object.fromEntries(TABS.map((paneTab) => [paneTab, paneFor(paneTab)])) as Record<
      WorkspaceTab,
      ReturnType<typeof paneFor>
    >;
  }, [
    controls,
    layout.usesSplitView,
    shellTabs,
    floatingTabsEnabled,
    insets,
    fabClearance,
    fabSize,
  ]);
  const selectTab = useSelectWorkspaceTab();
  // One reach header for the shell: the app bar above Pull requests and Usage and the list below
  // share it. Home draws its own inside its list.
  const reachCore = useReachabilityCoreState();
  useCollapseOnChange(reachCore, tab);
  // Tabs are panes of Home, not routes, so Back has nothing to pop and would leave the app.
  // An open search keeps Back for itself.
  useHardwareBack(
    tab !== "threads" && enabled.includes("threads") && searchResting === true,
    () => {
      selectTab("threads");
      return true;
    },
  );

  const renderPane = (tab: WorkspaceTab) =>
    tab === "threads" ? (
      <HomeRouteScreen />
    ) : tab === "usage" || tab === "workflows" ? (
      <WorkspacePageFrame width={workspacePageWidth ?? null}>
        <WorkspaceExtraTab tab={tab} />
      </WorkspacePageFrame>
    ) : layout.usesSplitView ? (
      <>
        <NativeStackScreenOptions options={{ headerShown: false }} />
        <AppBar
          embedded
          title={
            tab === "issues"
              ? gt({ context: "screen title, list of issues" })`Issues`
              : gt`Pull requests`
          }
        />
        <WorkspaceEmptyDetail tab={tab} />
      </>
    ) : tab === "issues" ? (
      <IssuesScreen
        renderFrame={(filters, list) => (
          <>
            <ListSearchToolbar tab="issues" filters={filters} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    ) : (
      <PullRequestsScreen
        renderFrame={(filters, list) => (
          <>
            <ListSearchToolbar tab="pullRequests" filters={filters} />
            <ScreenContent>{list}</ScreenContent>
          </>
        )}
      />
    );

  const renderShellTab = (paneTab: WorkspaceTab) => (
    <WorkspaceTabsContext value={panes[paneTab].context}>
      <SafeAreaInsetsContext value={panes[paneTab].insets}>
        {renderPane(paneTab)}
      </SafeAreaInsetsContext>
    </WorkspaceTabsContext>
  );

  return (
    <WorkspaceTabsContext value={panes[tab].context}>
      <View className={layout.usesSplitView ? "flex-1 bg-screen" : "flex-1 bg-header"}>
        {!layout.usesSplitView ? (
          <NativeStackScreenOptions options={{ headerShown: false }} />
        ) : null}
        {enabled.length === 0 ? (
          <SafeAreaInsetsContext value={panes[tab].insets}>
            {layout.usesSplitView ? <View className="flex-1 bg-screen" /> : <WorkspaceNoTabs />}
          </SafeAreaInsetsContext>
        ) : (
          <WorkspaceAppBarScope enabled={!layout.usesSplitView} renderHost={!shellTabs}>
            {shellTabs ? (
              <ReachabilityPullContext value={reachCore}>
                <Z0WorkspaceShell
                  tabs={shellTabs}
                  selected={shellTabs.includes(tab) ? tab : shellTabs[0]!}
                  onSelect={selectTab}
                  renderTab={renderShellTab}
                  headerBar={
                    tab === "threads" ? null : tab === "pullRequests" || tab === "usage" ? (
                      <ReachabilityHeader>
                        <WorkspaceAppBarHost insetTop={false} compact />
                      </ReachabilityHeader>
                    ) : (
                      <WorkspaceAppBarHost insetTop={false} compact />
                    )
                  }
                  islandStatus={{
                    callActive,
                    activeAgents,
                    pendingApprovals: needsYouEntries.length,
                    onOpenVoice: () => navigation.navigate("Z0Call"),
                    onOpenApprovals: () => selectTab("threads"),
                  }}
                  bottomOverlay={
                    <ThumbZoneDock
                      selectedTab={shellTabs.includes(tab) ? tab : shellTabs[0]!}
                      callActive={callActive}
                      onOpenVoice={() => navigation.navigate("Z0Call")}
                      onOpenSettings={() => selectTab("settings")}
                      liveStatus={{
                        callActive,
                        activeAgents,
                        pendingApprovals: needsYouEntries.length,
                        onOpenVoice: () => navigation.navigate("Z0Call"),
                        onOpenApprovals: () => selectTab("threads"),
                      }}
                    />
                  }
                />
              </ReachabilityPullContext>
            ) : (
              <WorkspaceTabPanes tabs={TABS} selected={tab} renderTab={renderShellTab} />
            )}
          </WorkspaceAppBarScope>
        )}
        {layout.usesSplitView || shellTabs ? null : floatingTabsEnabled ? (
          <FloatingWorkspaceTabs fillWidth onNewThread={startNewTask} />
        ) : (
          <AndroidWorkspaceNavigation onNewThread={startNewTask} />
        )}
      </View>
    </WorkspaceTabsContext>
  );
}

// Hidden, the page sits in the narrower pane beside the list; laying it out at the width it opens
// at keeps measured bars and breakpoints from catching up a frame after it appears.
function WorkspacePageFrame(props: {
  readonly width: number | null;
  readonly children: ReactNode;
}) {
  if (props.width === null) return props.children;
  return (
    <WorkspaceSettledContentWidthContext value={props.width}>
      <View style={{ flex: 1, width: props.width }}>{props.children}</View>
    </WorkspaceSettledContentWidthContext>
  );
}
