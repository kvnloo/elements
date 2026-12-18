import {
  navigationCustomizationAvailable,
  overflowNavigationTabs,
} from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useCloudAuth, useCloudUserEmail } from "../cloud/cloudAuth";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform, View } from "react-native";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { filterSettingsSections } from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { MOBILE_THEME_OPTIONS } from "../../lib/mobileTheme";
import { uxFeedbackStore } from "../../z0/feedback/uxFeedbackStore";
import { localVoiceTranscriberAtom } from "../voice-input/VoiceInputProvider";
import { voiceGrantAtom } from "../voice-input/voiceDestination";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { windowGlassLabel } from "../../z0/glass/windowGlass";
import { SecurityPostureBadge } from "../../z0/onboarding/SecurityPostureBadge";
import { useLaunchVisualOnboarding } from "../../z0/onboarding/Z0OnboardingLauncher";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsListContent />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : (state.routes[list + 1]?.name ?? null);
  });
  return { sidebar, selected };
}

function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <LocalSettingsRouteScreen />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const { availableTargets, selectedIds } = useSettingsEnvironmentFilter();
  const environmentMenu = useSettingsEnvironmentMenu();
  const showEnvironmentFilter = availableTargets.length > 1 || selectedIds !== null;
  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-screen">
        <SettingsScreen
          title={gt`Settings`}
          workspaceRoot={props.sidebar}
          menus={showEnvironmentFilter ? [environmentMenu] : undefined}
          search={
            workspace
              ? {
                  value: settingsQuery ?? "",
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  placeholder: gt`Search settings`,
                }
              : undefined
          }
        >
          <SettingsListContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & { readonly id: string };

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { isLoaded, isSignedIn } = useCloudAuth();
  const email = useCloudUserEmail();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const accountLabel = !isLoaded
    ? gt`Checking`
    : !isSignedIn
      ? gt`Sign in`
      : (email ?? gt`Signed in`);

  return (
    <SettingsList
      connections={[
        {
          id: "account",
          icon: "person.crop.circle",
          label: gt`T3 Account`,
          value: accountLabel,
          disabled: !isLoaded,
          onPress: () => navigation.navigate("SettingsAuth"),
        },
        environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length),
        {
          id: "SettingsNotifications",
          icon: "bell.badge",
          label: gt`Notifications`,
          target: "SettingsNotifications",
        },
      ]}
    />
  );
}

function LocalSettingsRouteScreen() {
  const gt = useGT();
  const { savedConnectionsById } = useSavedRemoteConnections();
  return (
    <SettingsList
      connections={[environmentsRow(gt`Environments`, Object.keys(savedConnectionsById).length)]}
    />
  );
}

function environmentsRow(label: string, count: number): SettingsListRow {
  return {
    id: "SettingsEnvironments",
    icon: "desktopcomputer",
    label,
    value: `${count}`,
    valuePosition: "trailing",
    target: "SettingsEnvironments",
  };
}

function SettingsList(props: { readonly connections: readonly SettingsListRow[] }) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface = use(SettingsSidebarContext) ? "bg-drawer" : "bg-screen";
  const insets = useSafeAreaInsets();
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? "";
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const primaryEnvironmentId = selectedTargets[0]?.environmentId ?? null;
  const overflowRows = useOverflowRows();
  const indexSections = useSettingsIndexSections();
  const sections = filterSettingsSections(
    [
      { rows: overflowRows },
      ...indexSections.slice(0, 1),
      { title: gt`Connections`, rows: props.connections },
      ...indexSections.slice(1),
    ],
    query,
    m,
  );

  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{
          // The workspace's clearance keeps the last row above its search field and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(Math.max(bottomSafeArea, 18) + 18, workspace?.bottomClearance ?? 0) -
                bottomSafeArea
              : Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
        }}
      >
        {query.trim().length === 0 ? (
          <SecurityPostureBadge environmentId={primaryEnvironmentId} />
        ) : null}
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection key={section.title ?? `untitled-${index}`} title={section.title}>
              {section.rows.map(({ id, ...row }) => (
                <SettingsRow key={id} {...row} />
              ))}
            </SettingsSection>
          ))
        ) : (
          <EmptyState
            variant="plain"
            title={gt`No results`}
            detail={gt`No settings match “${{ query: query.trim() }}”.`}
          />
        )}
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(): SettingsListSection[] {
  const gt = useGT();
  const uxQueuedCount = uxFeedbackStore.useStore((state) => state.items.length);
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const { launchOnboarding, launching, canLaunch } = useLaunchVisualOnboarding(
    selectedTargets[0]?.environmentId ?? null,
  );
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const { themeId, windowGlass, windowGlassBlurStrength } = useAppearancePreferences();
  const transcriber = useAtomValue(localVoiceTranscriberAtom);
  const grant = useAtomValue(voiceGrantAtom);
  const themeLabel = MOBILE_THEME_OPTIONS.find((theme) => theme.id === themeId)?.label ?? themeId;
  const appearanceSummary = [
    themeLabel,
    windowGlass === "off"
      ? null
      : `${windowGlassLabel(windowGlass)} ${Math.round(windowGlassBlurStrength * 100)}%`,
  ]
    .filter(Boolean)
    .join(" · ");
  const voiceSummary = grant
    ? gt`Cloud`
    : transcriber === "checking"
      ? undefined
      : transcriber
        ? gt`On device`
        : gt`Not set up`;
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Pick<SettingsListRow, "disabled" | "value">,
  ): SettingsListRow => ({ id: target, icon, label, target, ...extra });
  // With no server connected these pages have nothing to show, so they leave the list.
  const serverPages = (...rows: SettingsListRow[]) => (noServerTargets ? [] : rows);
  const serverPage = (target: SettingsPageTarget, icon: SettingsListRow["icon"], label: string) =>
    page(target, icon, label);
  // The same pages and groups as Settings on web, minus what mobile has no setting for.
  return [
    {
      rows: [
        ...(canLaunch
          ? [
              {
                id: "GuidedSetupSparks",
                icon: "star" as const,
                label: gt`Guided Setup & Sparks`,
                value: launching ? gt`Opening…` : undefined,
                disabled: launching,
                onPress: () => void launchOnboarding(),
              },
            ]
          : []),
        page("SettingsAppearance", "paintbrush", gt`Appearance`, { value: appearanceSummary }),
        page("SettingsVoice", "mic", gt`Voice`, { value: voiceSummary }),
        page("SettingsOrganization", "gearshape", gt`General`),
        page("SettingsThreadRows", "text.alignleft", gt`Thread rows`),
        page("SettingsFollowUp", "bubble.left.and.bubble.right", gt`Chat`),
        ...(navigationCustomizationAvailable()
          ? [page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`)]
          : []),
        page("SettingsKeyboard", "keyboard", gt`Keyboard`),
      ],
    },
    {
      title: gt`Agents`,
      rows: [
        ...serverPages(
          serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`),
          serverPage("SettingsThreads", "text.bubble", gt`Threads`),
        ),
        page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`),
      ],
    },
    {
      title: gt`Code`,
      rows: [
        page(
          "SettingsProjectOverview",
          "folder",
          gt`Projects`,
          selectedProjectKey !== null ? { value: projectLabel } : undefined,
        ),
        page("SettingsWavelength", "person.crop.circle", gt`Wavelength`),
        ...serverPages(
          serverPage(
            "SettingsEnvironmentSourceControl",
            "arrow.triangle.branch",
            gt`Source control & issues`,
          ),
          serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`),
        ),
      ],
    },
    {
      rows: [
        ...serverPages(
          serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`),
        ),
        page("SettingsLabs", "flask", gt`Labs`),
        page(
          "SettingsUxFeedback",
          "bolt.circle",
          gt`UX Feedback & Analytics`,
          uxQueuedCount > 0 ? { value: `${uxQueuedCount} queued` } : undefined,
        ),
        page("SettingsAbout", "info.circle", gt`About`),
        page("SettingsArchive", "archivebox", gt`Archive`),
      ],
    },
  ];
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabs =
    Platform.OS === "android" && layout.usesSplitView ? [] : overflowNavigationTabs(order, hidden);
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
