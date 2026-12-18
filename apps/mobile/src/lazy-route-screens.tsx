import { lazyScreen } from "./lib/lazyScreen";

// Route screens load on first navigation, so their modules do not run before Home's first paint.
export const ComponentCatalogScreen = lazyScreen(
  () =>
    (
      require("./features/development/ComponentCatalogScreen") as typeof import("./features/development/ComponentCatalogScreen")
    ).ComponentCatalogScreen,
);
export const PullRequestGuideStopScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/guide/PullRequestGuideScreen") as typeof import("./features/pull-requests/guide/PullRequestGuideScreen")
    ).PullRequestGuideStopScreen,
);
export const PullRequestInlineCommentScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestInlineCommentScreen") as typeof import("./features/pull-requests/PullRequestInlineCommentScreen")
    ).PullRequestInlineCommentScreen,
);
export const PullRequestDiscussionScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestDiscussionScreen") as typeof import("./features/pull-requests/PullRequestDiscussionScreen")
    ).PullRequestDiscussionScreen,
);
export const PullRequestRouteScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestRouteScreen") as typeof import("./features/pull-requests/PullRequestRouteScreen")
    ).PullRequestRouteScreen,
);
export const PullRequestFileRouteScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestRouteScreen") as typeof import("./features/pull-requests/PullRequestRouteScreen")
    ).PullRequestFileRouteScreen,
);
export const PullRequestFilesSheet = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestFiles") as typeof import("./features/pull-requests/PullRequestFiles")
    ).PullRequestFilesSheet,
);
export const PullRequestReviewSheet = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestReviewSheet") as typeof import("./features/pull-requests/PullRequestReviewSheet")
    ).PullRequestReviewSheet,
);
export const PullRequestReviewersScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestReviewersScreen") as typeof import("./features/pull-requests/PullRequestReviewersScreen")
    ).PullRequestReviewersScreen,
);
export const PullRequestLabelsScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestLabelsScreen") as typeof import("./features/pull-requests/PullRequestLabelsScreen")
    ).PullRequestLabelsScreen,
);
export const PullRequestEditScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestEditScreen") as typeof import("./features/pull-requests/PullRequestEditScreen")
    ).PullRequestEditScreen,
);
export const PullRequestFilterSearchScreen = lazyScreen(
  () =>
    (
      require("./features/pull-requests/PullRequestFilterSearchScreen") as typeof import("./features/pull-requests/PullRequestFilterSearchScreen")
    ).PullRequestFilterSearchScreen,
);
export const IssueAssigneesScreen = lazyScreen(
  () =>
    (
      require("./features/issues/IssueAssigneesScreen") as typeof import("./features/issues/IssueAssigneesScreen")
    ).IssueAssigneesScreen,
);
export const IssueEditScreen = lazyScreen(
  () =>
    (
      require("./features/issues/IssueEditScreen") as typeof import("./features/issues/IssueEditScreen")
    ).IssueEditScreen,
);
export const IssueLabelsScreen = lazyScreen(
  () =>
    (
      require("./features/issues/IssueLabelsScreen") as typeof import("./features/issues/IssueLabelsScreen")
    ).IssueLabelsScreen,
);
export const IssueFilterSearchScreen = lazyScreen(
  () =>
    (
      require("./features/issues/IssueFilterSearchScreen") as typeof import("./features/issues/IssueFilterSearchScreen")
    ).IssueFilterSearchScreen,
);
export const IssueRouteScreen = lazyScreen(
  () =>
    (
      require("./features/issues/IssueRouteScreen") as typeof import("./features/issues/IssueRouteScreen")
    ).IssueRouteScreen,
);
export const ArchivedThreadsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/archive/ArchivedThreadsRouteScreen") as typeof import("./features/archive/ArchivedThreadsRouteScreen")
    ).ArchivedThreadsRouteScreen,
);
export const ConnectOnboardingRouteScreen = lazyScreen(
  () =>
    (
      require("./features/cloud/ConnectOnboardingRouteScreen") as typeof import("./features/cloud/ConnectOnboardingRouteScreen")
    ).ConnectOnboardingRouteScreen,
);
export const AttachmentFileScreen = lazyScreen(
  () =>
    (
      require("./features/files/AttachmentFileScreen") as typeof import("./features/files/AttachmentFileScreen")
    ).AttachmentFileScreen,
);
export const ThreadFilesTreeScreen = lazyScreen(
  () =>
    (
      require("./features/files/ThreadFilesRouteScreen") as typeof import("./features/files/ThreadFilesRouteScreen")
    ).ThreadFilesTreeScreen,
);
export const ThreadFileScreen = lazyScreen(
  () =>
    (
      require("./features/files/ThreadFilesRouteScreen") as typeof import("./features/files/ThreadFilesRouteScreen")
    ).ThreadFileScreen,
);
export const ReviewCommentComposerSheet = lazyScreen(
  () =>
    (
      require("./features/review/ReviewCommentComposerSheet") as typeof import("./features/review/ReviewCommentComposerSheet")
    ).ReviewCommentComposerSheet,
);
export const ReviewSheet = lazyScreen(
  () =>
    (require("./features/review/ReviewSheet") as typeof import("./features/review/ReviewSheet"))
      .ReviewSheet,
);
export const ThreadTerminalRouteScreen = lazyScreen(
  () =>
    (
      require("./features/terminal/ThreadTerminalRouteScreen") as typeof import("./features/terminal/ThreadTerminalRouteScreen")
    ).ThreadTerminalRouteScreen,
);
export const DevicePreviewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/devices/DevicePreviewRouteScreen") as typeof import("./features/devices/DevicePreviewRouteScreen")
    ).DevicePreviewRouteScreen,
);
export const BrowserPreviewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/browser/BrowserPreviewRouteScreen") as typeof import("./features/browser/BrowserPreviewRouteScreen")
    ).BrowserPreviewRouteScreen,
);
export const LocalPreviewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/browser/LocalPreviewRouteScreen") as typeof import("./features/browser/LocalPreviewRouteScreen")
    ).LocalPreviewRouteScreen,
);
export const GitBranchesSheet = lazyScreen(
  () =>
    (
      require("./features/threads/git/GitBranchesSheet") as typeof import("./features/threads/git/GitBranchesSheet")
    ).GitBranchesSheet,
);
export const GitCommitSheet = lazyScreen(
  () =>
    (
      require("./features/threads/git/GitCommitSheet") as typeof import("./features/threads/git/GitCommitSheet")
    ).GitCommitSheet,
);
export const GitConfirmSheet = lazyScreen(
  () =>
    (
      require("./features/threads/git/GitConfirmSheet") as typeof import("./features/threads/git/GitConfirmSheet")
    ).GitConfirmSheet,
);
export const GitOverviewSheet = lazyScreen(
  () =>
    (
      require("./features/threads/git/GitOverviewSheet") as typeof import("./features/threads/git/GitOverviewSheet")
    ).GitOverviewSheet,
);
export const ThreadPullRequestsSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadPullRequestsSheet") as typeof import("./features/threads/ThreadPullRequestsSheet")
    ).ThreadPullRequestsSheet,
);
export const ThreadAgentsSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadAgentsSheet") as typeof import("./features/threads/ThreadAgentsSheet")
    ).ThreadAgentsSheet,
);
export const LinkedThreadSheet = lazyScreen(
  () =>
    (
      require("./features/threads/LinkedThreadSheet") as typeof import("./features/threads/LinkedThreadSheet")
    ).LinkedThreadSheet,
);
export const ThreadGuestShareSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadGuestShareSheet") as typeof import("./features/threads/ThreadGuestShareSheet")
    ).ThreadGuestShareSheet,
);
export const ThreadWorkspaceSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadWorkspaceSheet") as typeof import("./features/threads/ThreadWorkspaceSheet")
    ).ThreadWorkspaceSheet,
);
export const ThreadHandoffSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadHandoffSheet") as typeof import("./features/threads/ThreadHandoffSheet")
    ).ThreadHandoffSheet,
);
export const ThreadBackgroundWorkSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadBackgroundWorkSheet") as typeof import("./features/threads/ThreadBackgroundWorkSheet")
    ).ThreadBackgroundWorkSheet,
);
export const ThreadQueueSheet = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadQueueControl") as typeof import("./features/threads/ThreadQueueControl")
    ).ThreadQueueSheet,
);
export const McpAppFullscreenScreen = lazyScreen(
  () =>
    (
      require("./features/threads/McpAppFullscreenScreen") as typeof import("./features/threads/McpAppFullscreenScreen")
    ).McpAppFullscreenScreen,
);
export const ConnectionsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/connection/ConnectionsRouteScreen") as typeof import("./features/connection/ConnectionsRouteScreen")
    ).ConnectionsRouteScreen,
);
export const ConnectionsNewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/connection/ConnectionsNewRouteScreen") as typeof import("./features/connection/ConnectionsNewRouteScreen")
    ).ConnectionsNewRouteScreen,
);
export const AddProjectDestinationRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectDestinationRoute") as typeof import("./features/projects/AddProjectDestinationRoute")
    ).AddProjectDestinationRoute,
);
export const AddProjectLocalRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectLocalRoute") as typeof import("./features/projects/AddProjectLocalRoute")
    ).AddProjectLocalRoute,
);
export const ThreadWorkspaceFolderRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectLocalRoute") as typeof import("./features/projects/AddProjectLocalRoute")
    ).ThreadWorkspaceFolderRoute,
);
export const AddProjectNewRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectNewRoute") as typeof import("./features/projects/AddProjectNewRoute")
    ).AddProjectNewRoute,
);
export const AddProjectRepositoryRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectRepositoryRoute") as typeof import("./features/projects/AddProjectRepositoryRoute")
    ).AddProjectRepositoryRoute,
);
export const AddProjectSourceRoute = lazyScreen(
  () =>
    (
      require("./features/projects/AddProjectSourceRoute") as typeof import("./features/projects/AddProjectSourceRoute")
    ).AddProjectSourceRoute,
);
export const NewTaskBranchPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/NewTaskContextPickerScreens") as typeof import("./features/threads/NewTaskContextPickerScreens")
    ).NewTaskBranchPickerRouteScreen,
);
export const NewTaskEnvironmentPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/NewTaskContextPickerScreens") as typeof import("./features/threads/NewTaskContextPickerScreens")
    ).NewTaskEnvironmentPickerRouteScreen,
);
export const NewTaskRepositoriesPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/NewTaskContextPickerScreens") as typeof import("./features/threads/NewTaskContextPickerScreens")
    ).NewTaskRepositoriesPickerRouteScreen,
);
export const ExistingThreadSettingsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadSettingsSheet") as typeof import("./features/threads/ThreadSettingsSheet")
    ).ExistingThreadSettingsRouteScreen,
);
export const NewTaskThreadSettingsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadSettingsSheet") as typeof import("./features/threads/ThreadSettingsSheet")
    ).NewTaskThreadSettingsRouteScreen,
);
export const SettingsNavigationRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsNavigationRouteScreen") as typeof import("./features/settings/SettingsNavigationRouteScreen")
    ).SettingsNavigationRouteScreen,
);
export const SettingsThreadRowsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsThreadRowsRouteScreen") as typeof import("./features/settings/SettingsThreadRowsRouteScreen")
    ).SettingsThreadRowsRouteScreen,
);
export const SettingsAppearanceRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsAppearanceRouteScreen") as typeof import("./features/settings/SettingsAppearanceRouteScreen")
    ).SettingsAppearanceRouteScreen,
);
export const SettingsClientStorageRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsClientStorageRouteScreen") as typeof import("./features/settings/SettingsClientStorageRouteScreen")
    ).SettingsClientStorageRouteScreen,
);
export const SettingsDiagnosticsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/diagnostics/SettingsDiagnosticsRouteScreen") as typeof import("./features/diagnostics/SettingsDiagnosticsRouteScreen")
    ).SettingsDiagnosticsRouteScreen,
);
export const SettingsUxFeedbackRouteScreen = lazyScreen(
  () =>
    (
      require("./z0/feedback/SettingsUxFeedbackRouteScreen") as typeof import("./z0/feedback/SettingsUxFeedbackRouteScreen")
    ).SettingsUxFeedbackRouteScreen,
);
export const SettingsProviderAccountsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsProviderAccountsRouteScreen") as typeof import("./features/settings/SettingsProviderAccountsRouteScreen")
    ).SettingsProviderAccountsRouteScreen,
);
export const SettingsAuthRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsAuthRouteScreen") as typeof import("./features/settings/SettingsAuthRouteScreen")
    ).SettingsAuthRouteScreen,
);
export const SettingsEnvironmentDetailRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsEnvironmentDetailRouteScreen") as typeof import("./features/settings/SettingsEnvironmentDetailRouteScreen")
    ).SettingsEnvironmentDetailRouteScreen,
);
export const SettingsIssueTrackerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsSourceControlDetailRouteScreens") as typeof import("./features/settings/SettingsSourceControlDetailRouteScreens")
    ).SettingsIssueTrackerRouteScreen,
);
export const SettingsSourceControlProviderRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsSourceControlDetailRouteScreens") as typeof import("./features/settings/SettingsSourceControlDetailRouteScreens")
    ).SettingsSourceControlProviderRouteScreen,
);
export const SettingsEnvironmentsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsEnvironmentsRouteScreen") as typeof import("./features/settings/SettingsEnvironmentsRouteScreen")
    ).SettingsEnvironmentsRouteScreen,
);
export const SettingsFollowUpRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsFollowUpRouteScreen") as typeof import("./features/settings/SettingsFollowUpRouteScreen")
    ).SettingsFollowUpRouteScreen,
);
export const SettingsLanguageRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsLanguageRouteScreen") as typeof import("./features/settings/SettingsLanguageRouteScreen")
    ).SettingsLanguageRouteScreen,
);
export const SettingsEnvironmentMaintenanceRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsServerControlsRouteScreen") as typeof import("./features/settings/SettingsServerControlsRouteScreen")
    ).SettingsEnvironmentMaintenanceRouteScreen,
);
export const SettingsThreadsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsServerControlsRouteScreen") as typeof import("./features/settings/SettingsServerControlsRouteScreen")
    ).SettingsThreadsRouteScreen,
);
export const SettingsWorktreesRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsServerControlsRouteScreen") as typeof import("./features/settings/SettingsServerControlsRouteScreen")
    ).SettingsWorktreesRouteScreen,
);
export const SettingsEnvironmentSourceControlRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsServerControlsRouteScreen") as typeof import("./features/settings/SettingsServerControlsRouteScreen")
    ).SettingsEnvironmentSourceControlRouteScreen,
);
export const SettingsScheduledTasksRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsScheduledTasksRouteScreen") as typeof import("./features/settings/SettingsScheduledTasksRouteScreen")
    ).SettingsScheduledTasksRouteScreen,
);
export const SettingsScheduledTaskNewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsScheduledTasksRouteScreen") as typeof import("./features/settings/SettingsScheduledTasksRouteScreen")
    ).SettingsScheduledTaskNewRouteScreen,
);
export const SettingsScheduledTaskEditRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsScheduledTasksRouteScreen") as typeof import("./features/settings/SettingsScheduledTasksRouteScreen")
    ).SettingsScheduledTaskEditRouteScreen,
);
export const ScheduledTaskModelPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/ScheduledTaskPickerScreens") as typeof import("./features/settings/ScheduledTaskPickerScreens")
    ).ScheduledTaskModelPickerRouteScreen,
);
export const ScheduledTaskBranchPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/ScheduledTaskPickerScreens") as typeof import("./features/settings/ScheduledTaskPickerScreens")
    ).ScheduledTaskBranchPickerRouteScreen,
);
export const ScheduledTaskThreadPickerRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/ScheduledTaskPickerScreens") as typeof import("./features/settings/ScheduledTaskPickerScreens")
    ).ScheduledTaskThreadPickerRouteScreen,
);
export const SettingsKeyboardRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsKeyboardRouteScreen") as typeof import("./features/settings/SettingsKeyboardRouteScreen")
    ).SettingsKeyboardRouteScreen,
);
export const SettingsLegalRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsLegalRouteScreen") as typeof import("./features/settings/SettingsLegalRouteScreen")
    ).SettingsLegalRouteScreen,
);
export const SettingsVoiceRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsVoiceRouteScreen") as typeof import("./features/settings/SettingsVoiceRouteScreen")
    ).SettingsVoiceRouteScreen,
);
export const SettingsVoiceModelsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsVoiceModelsRouteScreen") as typeof import("./features/settings/SettingsVoiceModelsRouteScreen")
    ).SettingsVoiceModelsRouteScreen,
);
export const SettingsOpenSourceLicenseRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsOpenSourceLicensesRouteScreen") as typeof import("./features/settings/SettingsOpenSourceLicensesRouteScreen")
    ).SettingsOpenSourceLicenseRouteScreen,
);
export const SettingsOpenSourceLicensesRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsOpenSourceLicensesRouteScreen") as typeof import("./features/settings/SettingsOpenSourceLicensesRouteScreen")
    ).SettingsOpenSourceLicensesRouteScreen,
);
export const SettingsProjectGroupingRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsProjectGroupingRouteScreen") as typeof import("./features/settings/SettingsProjectGroupingRouteScreen")
    ).SettingsProjectGroupingRouteScreen,
);
export const SettingsProjectOverviewRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsProjectOverviewRouteScreen") as typeof import("./features/settings/SettingsProjectOverviewRouteScreen")
    ).SettingsProjectOverviewRouteScreen,
);
export const UsageLimitAccountScreen = lazyScreen(
  () =>
    (
      require("./features/usage/UsageLimitsPooled") as typeof import("./features/usage/UsageLimitsPooled")
    ).UsageLimitAccountScreen,
);
export const UsageRouteScreen = lazyScreen(
  () =>
    (
      require("./features/usage/UsageRouteScreen") as typeof import("./features/usage/UsageRouteScreen")
    ).UsageRouteScreen,
);
export const WavelengthRouteScreen = lazyScreen(
  () =>
    (
      require("./features/social/WavelengthRouteScreen") as typeof import("./features/social/WavelengthRouteScreen")
    ).WavelengthRouteScreen,
);

export const HermesRouteScreen = lazyScreen(
  () =>
    (
      require("./features/hermes/HermesRouteScreen") as typeof import("./features/hermes/HermesRouteScreen")
    ).HermesRouteScreen,
);
export const WorkflowRunRouteScreen = lazyScreen(
  () =>
    (
      require("./features/workflows/WorkflowRunRouteScreen") as typeof import("./features/workflows/WorkflowRunRouteScreen")
    ).WorkflowRunRouteScreen,
);
export const WorkflowStepSheet = lazyScreen(
  () =>
    (
      require("./features/workflows/WorkflowStepSheet") as typeof import("./features/workflows/WorkflowStepSheet")
    ).WorkflowStepSheet,
);
export const SettingsAboutRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsAboutRouteScreen") as typeof import("./features/settings/SettingsAboutRouteScreen")
    ).SettingsAboutRouteScreen,
);
export const SettingsNotificationsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/SettingsNotificationsRouteScreen") as typeof import("./features/settings/SettingsNotificationsRouteScreen")
    ).SettingsNotificationsRouteScreen,
);
export const SettingsLabsRouteScreen = lazyScreen(
  () =>
    (
      require("./features/settings/ThreadSettingsSections") as typeof import("./features/settings/ThreadSettingsSections")
    ).SettingsLabsRouteScreen,
);
export const ThreadRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadRouteScreen") as typeof import("./features/threads/ThreadRouteScreen")
    ).ThreadRouteScreen,
);
export const FullscreenThreadRouteScreen = lazyScreen(
  () =>
    (
      require("./features/threads/ThreadRouteScreen") as typeof import("./features/threads/ThreadRouteScreen")
    ).FullscreenThreadRouteScreen,
);
