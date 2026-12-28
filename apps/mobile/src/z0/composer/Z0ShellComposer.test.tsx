import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, type SidebarProjectGroupingMode } from "@t3tools/contracts";

interface MockEnv {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connectionState: "connected" | "disconnected";
}

interface MockPermissionAtom {
  readonly kind: "ask" | "topic";
  readonly environmentId: EnvironmentId | null;
}

const mocks = vi.hoisted(() => ({
  environments: [] as ReadonlyArray<MockEnv>,
  projects: [] as ReadonlyArray<EnvironmentProject>,
  selectedEnvironmentId: null as EnvironmentId | null,
  selectedProjectKey: null as string | null,
  projectGroupingMode: "repository" as SidebarProjectGroupingMode,
  draftText: "voice",
  permissionsByEnv: new Map<string, { readonly ask: boolean; readonly topic: boolean }>(),
  permissionLookups: [] as Array<{
    readonly kind: "ask" | "topic";
    readonly environmentId: EnvironmentId | null;
  }>,
  topicInsightsCalls: [] as Array<{
    readonly topic: string;
    readonly environmentId: EnvironmentId | null;
    readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  }>,
}));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => {
    if (atom && typeof atom === "object" && "kind" in atom && "environmentId" in atom) {
      const lookup = atom as MockPermissionAtom;
      mocks.permissionLookups.push(lookup);
      if (!lookup.environmentId) return false;
      const entry = mocks.permissionsByEnv.get(lookup.environmentId);
      if (!entry) return false;
      return lookup.kind === "ask" ? entry.ask : entry.topic;
    }
    return { providersByEnvironmentId: new Map() };
  },
}));

vi.mock("react-native", () => ({
  Keyboard: {
    dismiss: vi.fn(),
    addListener: () => ({ remove: vi.fn() }),
  },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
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
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
      <div data-testid={testID}>{children}</div>
    ),
  },
}));

vi.mock("../../features/home/home-list-filter-menu", () => ({
  homeListFilterEnvironments: (envs: ReadonlyArray<MockEnv>) => envs,
}));

vi.mock("../../features/home/home-list-options", () => ({
  useHomeListOptions: () => ({
    options: {
      selectedEnvironmentId: mocks.selectedEnvironmentId,
      selectedProjectKey: mocks.selectedProjectKey,
      projectGroupingMode: mocks.projectGroupingMode,
    },
    setSelectedEnvironmentId: vi.fn(),
    setSelectedProjectKey: vi.fn(),
  }),
}));

vi.mock("../../features/layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));

vi.mock("../../state/entities", () => ({
  useProjects: () => mocks.projects,
  useVisibleThreadShells: () => [],
  useEnvironmentServerConfig: () => null,
}));

vi.mock("../../state/presentation", () => ({
  threadListEnvironmentsAtom: { kind: "list-envs" },
}));

vi.mock("../../state/workspace", () => ({
  useWorkspaceState: () => ({ environments: mocks.environments }),
}));

vi.mock("../../state/server", () => ({
  serverEnvironment: {
    threadIntelAskSearch: {
      permissionAtom: (environmentId: EnvironmentId | null): MockPermissionAtom => ({
        kind: "ask",
        environmentId,
      }),
    },
    threadIntelTopicInsights: {
      permissionAtom: (environmentId: EnvironmentId | null): MockPermissionAtom => ({
        kind: "topic",
        environmentId,
      }),
    },
  },
}));

vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: () => ({ text: mocks.draftText }),
  setComposerDraftText: vi.fn(),
  setStickyComposerModelSelection: vi.fn(),
  updateComposerDraftSettings: vi.fn(),
  useComposerDraft: () => ({ text: mocks.draftText, modelSelection: null }),
}));

vi.mock("../../components/ComposerToolbar", () => ({
  ComposerActionButton: () => <button type="button" />,
}));

vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: () => <input />,
}));

vi.mock("../../components/ComposerSurface", () => ({
  ComposerSurface: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useComposerChrome: () => ({ usesLargeControls: false, paddingVertical: 6 }),
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => <span />,
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));

vi.mock("../../features/threads/ComposerCommandPopover", () => ({
  ComposerCommandPopover: () => null,
}));

vi.mock("../../features/threads/ComposerPopoverAnchor", () => ({
  ComposerPopoverAnchor: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../../features/threads/ComposerUsageLimits", () => ({
  ComposerUsageLimits: () => null,
}));

vi.mock("../../features/threads/use-composer-command-menu", () => ({
  useComposerCommandMenu: () => ({
    trigger: null,
    items: [],
    skills: [],
    selection: { start: 0, end: 0 },
    isLoading: false,
    error: null,
    onSelect: vi.fn(),
    onSelectionChange: vi.fn(),
  }),
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeVariables: {
      "--color-foreground": "#ffffff",
      "--color-primary": "#d7b986",
      "--color-primary-foreground": "#000000",
      "--color-primary-text": "#d7b986",
      "--color-foreground-muted": "#999999",
      "--color-card-alt": "#1a1a1a",
      "--color-icon-muted": "#888888",
    },
    themeAppearance: "dark",
  }),
}));

vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
}));

vi.mock("../../features/voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({
    state: "idle",
    isAvailable: false,
    dictationAvailability: "unavailable",
    start: vi.fn(),
    cancel: vi.fn(),
  }),
}));

vi.mock("../../lib/mobileTheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/mobileTheme")>();
  return {
    ...actual,
    flattenThemeColor: () => "#111111",
    themeColorWithAlpha: () => "rgba(0,0,0,0.96)",
    themeColorWithContrast: () => "#ffffff",
  };
});

vi.mock("../dock/dockTokens", () => ({
  resolveDockColors: () => ({
    screen: "#000000",
    background: "#111111",
    border: "#333333",
  }),
}));

vi.mock("../gestures/useZ0Handedness", () => ({
  useZ0Handedness: () => ({ layout: { flexDirection: "row" } }),
}));

vi.mock("../gestures/z0Haptics", () => ({
  z0Haptics: { tick: vi.fn(), confirm: vi.fn() },
}));

vi.mock("../gestures/Z0ComposerMicButton", () => ({
  Z0ComposerMicButton: () => null,
}));

vi.mock("../hermes/useHermesChats", () => ({
  useHermesChats: () => ({ conversations: [] }),
  filterHermesConversations: () => [],
}));

vi.mock("../filters/HomeFilterSheet", () => ({
  HomeFilterSheet: () => null,
}));

vi.mock("../filters/ActiveFilterStrip", () => ({
  ActiveFilterStrip: () => null,
}));

vi.mock("../sparks/SparkContextChip", () => ({
  SparkContextChip: () => null,
}));

vi.mock("./attachedBarMotion", () => ({
  ATTACHED_BAR_ENTERING: undefined,
  ATTACHED_BAR_EXITING: undefined,
}));

vi.mock("./AttachedTargetBar", () => ({
  AttachedTargetBar: () => null,
}));

vi.mock("./HomeFilterButton", () => ({
  HomeFilterButton: () => null,
}));

vi.mock("./useAttachedComposerSend", () => ({
  useAttachedComposerSend: () => ({
    submitting: false,
    sendReplyIntoAttached: vi.fn(),
    startNewTask: vi.fn(),
  }),
}));

vi.mock("./ComposerModelChip", () => ({
  ComposerModelChip: () => null,
}));

vi.mock("./ComposerModelPickerSheet", () => ({
  ComposerModelPickerSheet: () => null,
}));

vi.mock("./KeyboardDock", () => ({
  KeyboardDock: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../threadIntel/mobileThreadIntelStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../threadIntel/mobileThreadIntelStore")>();
  return {
    ...actual,
    openMobileTopicInsights: (input: {
      readonly topic: string;
      readonly environmentId: EnvironmentId | null;
      readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
    }) => {
      mocks.topicInsightsCalls.push(input);
      actual.openMobileTopicInsights(input);
    },
  };
});

import { buildHomeProjectScopes } from "../../features/home/homeThreadList";
import { closeMobileTopicInsights } from "../threadIntel/mobileThreadIntelStore";
import { Z0ShellComposer } from "./Z0ShellComposer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

describe("Z0ShellComposer thread-intel project scope", () => {
  const primaryEnv = EnvironmentId.make("env-primary");
  const remoteEnv = EnvironmentId.make("env-remote");
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.environments = [
      { environmentId: primaryEnv, label: "Primary", connectionState: "connected" },
      { environmentId: remoteEnv, label: "Remote", connectionState: "connected" },
    ];
    mocks.projects = [];
    mocks.selectedEnvironmentId = null;
    mocks.selectedProjectKey = null;
    mocks.projectGroupingMode = "repository";
    mocks.draftText = "voice";
    mocks.permissionsByEnv = new Map([
      [primaryEnv, { ask: true, topic: true }],
      [remoteEnv, { ask: true, topic: true }],
    ]);
    mocks.permissionLookups = [];
    mocks.topicInsightsCalls = [];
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

  const renderComposer = async () => {
    await act(async () => {
      root.render(<Z0ShellComposer />);
    });
  };

  it("uses the remote project environment for permissions and Topic PM launch under All Environments", async () => {
    const remoteProject = makeProject({
      environmentId: remoteEnv,
      id: ProjectId.make("proj-remote"),
      title: "remote-repo",
    });
    mocks.projects = [remoteProject];
    const scopes = buildHomeProjectScopes({
      projects: mocks.projects,
      environmentId: null,
      projectGroupingMode: "repository",
    });
    mocks.selectedProjectKey = scopes[0]!.key;
    // Primary env lacks thread-intel permission, while remote env owns the scoped project and grants it.
    mocks.permissionsByEnv = new Map([
      [primaryEnv, { ask: false, topic: false }],
      [remoteEnv, { ask: true, topic: true }],
    ]);

    await renderComposer();

    const topicBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="home-composer-topic-pm"]',
    );
    expect(topicBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="home-composer-ask-ai"]')).not.toBeNull();

    await act(async () => {
      topicBtn!.click();
    });

    expect(mocks.topicInsightsCalls).toHaveLength(1);
    expect(mocks.topicInsightsCalls[0]).toEqual({
      topic: "voice",
      environmentId: remoteEnv,
      projectIds: [ProjectId.make("proj-remote")],
    });
  });

  it("scopes grouped multi-environment projects to matching projectIds on the chosen environment", async () => {
    const sharedIdentity = {
      canonicalKey: "github.com/example/elements",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "git@github.com:example/elements.git",
      },
    };
    mocks.projects = [
      makeProject({
        environmentId: primaryEnv,
        id: ProjectId.make("proj-primary"),
        title: "elements",
        repositoryIdentity: sharedIdentity,
      }),
      makeProject({
        environmentId: remoteEnv,
        id: ProjectId.make("proj-remote"),
        title: "elements",
        repositoryIdentity: sharedIdentity,
      }),
    ];
    const scopes = buildHomeProjectScopes({
      projects: mocks.projects,
      environmentId: null,
      projectGroupingMode: "repository",
    });
    expect(scopes).toHaveLength(1);
    mocks.selectedProjectKey = scopes[0]!.key;

    await renderComposer();

    const topicBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="home-composer-topic-pm"]',
    );
    expect(topicBtn).not.toBeNull();

    await act(async () => {
      topicBtn!.click();
    });

    expect(mocks.topicInsightsCalls).toHaveLength(1);
    expect(mocks.topicInsightsCalls[0]).toEqual({
      topic: "voice",
      environmentId: primaryEnv,
      projectIds: [ProjectId.make("proj-primary")],
    });
  });

  it("omits projectIds when no project scope is selected", async () => {
    await renderComposer();

    const topicBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="home-composer-topic-pm"]',
    );
    expect(topicBtn).not.toBeNull();

    await act(async () => {
      topicBtn!.click();
    });

    expect(mocks.topicInsightsCalls).toHaveLength(1);
    expect(mocks.topicInsightsCalls[0]).toEqual({
      topic: "voice",
      environmentId: primaryEnv,
    });
  });
});
