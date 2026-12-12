/**
 * Pure reach table (no RN imports) shared by the route screen, vitest and surface-coverage.py.
 * Every `route` surface that has no linking path of its own gets a deterministic deep link
 * `<scheme>://showcase/surface?id=route:<RouteName>`; every `state` surface opens through
 * `<scheme>://showcase/surface?id=state:<file>`. Both exist only in EXPO_PUBLIC_SHOWCASE=1 builds.
 */

export interface ShowcaseFixtureIds {
  readonly environmentId: string;
  readonly threadId: string;
}

type Params = Readonly<Record<string, unknown>>;
type ParamsFactory = (ids: ShowcaseFixtureIds) => Params;

const PROJECT_ID = "showcase-project";
const REPOSITORY = "t3tools/showcase";
const SHA = "0123456789abcdef0123456789abcdef01234567";

const none: ParamsFactory = () => ({});
const env: ParamsFactory = (i) => ({ environmentId: i.environmentId });
const thread: ParamsFactory = (i) => ({ environmentId: i.environmentId, threadId: i.threadId });
const pr: ParamsFactory = (i) => ({
  environmentId: i.environmentId,
  projectId: PROJECT_ID,
  repository: REPOSITORY,
  number: 1,
});
const issue: ParamsFactory = (i) => ({
  environmentId: i.environmentId,
  projectId: PROJECT_ID,
  tracker: "github",
  scope: REPOSITORY,
  issueKey: "1",
});
const withExtra =
  (base: ParamsFactory, extra: Params): ParamsFactory =>
  (i) => ({ ...base(i), ...extra });
const filterSearch =
  (kind: string): ParamsFactory =>
  (i) => ({
    kind,
    environmentId: i.environmentId,
    environmentIds: [i.environmentId],
    suggestions: [],
  });
const attachment = withExtra(thread, {
  attachmentId: "showcase-attachment",
  name: "notes.txt",
  mimeType: "text/plain",
  sizeBytes: "128",
});

/** The 60 `navigate()`-only / parameterized routes, each with fixture params. */
export const SHOWCASE_ROUTE_REACH: Readonly<Record<string, ParamsFactory>> = {
  Home: none,
  SettingsEnvironmentDetail: env,
  SettingsSourceControlProvider: withExtra(env, { provider: "github" }),
  SettingsIssueTracker: withExtra(env, { tracker: "github" }),
  SettingsVoice: none,
  SettingsVoiceModels: none,
  SettingsScheduledTaskEdit: withExtra(env, { taskId: "showcase-task" }),
  SettingsScheduledTaskBranch: withExtra(env, { taskId: "showcase-task" }),
  SettingsScheduledTaskThread: withExtra(env, { taskId: "showcase-task" }),
  SettingsScheduledTaskModel: withExtra(env, { taskId: "showcase-task" }),
  SettingsUsageAccount: withExtra(env, { accountId: "showcase-account" }),
  SettingsOpenSourceLicense: () => ({ name: "react-native" }),
  PullRequest: pr,
  PullRequestGuideStop: withExtra(pr, {
    position: 0,
    guideHeadSha: SHA,
    guideGeneratedAt: "2026-01-01T00:00:00.000Z",
  }),
  PullRequestFile: withExtra(pr, { path: "README.md" }),
  PullRequestFiles: pr,
  PullRequestReviewers: pr,
  PullRequestLabels: pr,
  PullRequestFilterSearch: filterSearch("label"),
  PullRequestDiscussion: pr,
  PullRequestInlineComment: withExtra(pr, {
    path: "README.md",
    headSha: SHA,
    code: "+ showcase",
    position: { side: "RIGHT", line: 1 },
  }),
  PullRequestReview: pr,
  PullRequestEdit: withExtra(pr, { field: "title" }),
  Issue: issue,
  IssueEdit: withExtra(issue, { field: "title" }),
  IssueLabels: issue,
  IssueAssignees: issue,
  IssueFilterSearch: filterSearch("label"),
  Thread: thread,
  NewTaskProject: env,
  NewTaskEnvironment: none,
  NewTaskBranch: none,
  NewTaskRepositories: none,
  NewTaskThreadSettings: none,
  NewTaskFile: env,
  NewTaskAttachment: attachment,
  ThreadTerminal: withExtra(thread, { terminalId: "term-1" }),
  ThreadInspectorFullscreen: thread,
  ThreadDevicePreview: thread,
  ThreadBrowserPreview: thread,
  ThreadLocalPreview: thread,
  ThreadReview: thread,
  ThreadReviewComment: withExtra(thread, { path: "README.md" }),
  ThreadFiles: thread,
  ThreadFile: withExtra(thread, { path: "README.md" }),
  ThreadMcpApp: thread,
  ThreadAttachment: attachment,
  ThreadSettingsSheet: withExtra(thread, { draftKey: "showcase-draft" }),
  ThreadQueue: thread,
  WorkflowRun: (i) => ({ environmentId: i.environmentId, runId: "showcase-run" }),
  WorkflowStep: (i) => ({ environmentId: i.environmentId, runId: "showcase-run", step: "plan" }),
  ThreadBackgroundWork: thread,
  ThreadAgents: thread,
  LinkedThread: (i) => ({
    viaEnvironmentId: i.environmentId,
    environmentId: i.environmentId,
    threadId: i.threadId,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- showcase fixture data, not product copy.
    label: "Linked",
  }),
  LinkedThreadFullscreen: (i) => ({
    viaEnvironmentId: i.environmentId,
    environmentId: i.environmentId,
    threadId: i.threadId,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- showcase fixture data, not product copy.
    label: "Linked",
  }),
  ThreadGuestShare: thread,
  ThreadWorkspaceFolder: withExtra(thread, { mode: "directory" }),
  // `mode` picks the sheet body; without it ThreadWorkspace drew a bare CTA and no destination picker
  // (R36 P1-5).
  ThreadWorkspace: withExtra(thread, { mode: "project" }),
  ThreadHandoff: thread,
  GitOverview: thread,
  ThreadPullRequests: thread,
  GitCommit: thread,
  GitBranches: thread,
  GitConfirm: withExtra(thread, { action: "commit" }),
};

/** The 10 `state` surfaces, keyed by their surfaces.json id. */
export const SHOWCASE_STATE_IDS = [
  "state:components/LoadingScreen.tsx",
  "state:components/RenderErrorBoundary.tsx",
  "state:components/ui/EmptyState.tsx",
  "state:components/ui/ErrorBanner.tsx",
  "state:components/ui/LoadingStrip.tsx",
  "state:features/files/WorkspaceFilePreviewError.tsx",
  "state:features/layout/WorkspaceEmptyDetail.tsx",
  "state:features/layout/workspace/WorkspaceListEmptyDetail.tsx",
  "state:features/pull-requests/PullRequestOverviewLoading.tsx",
  "state:features/threads/ComposerErrorNotice.tsx",
] as const;

/**
 * Routes that read the new-task flow, which only a draft `Thread` route below them owns. Opened
 * bare they bounce to the project picker and every capture reads "Choose project".
 */
export const SHOWCASE_DRAFT_ROUTES: ReadonlyArray<string> = [
  "NewTaskEnvironment",
  "NewTaskBranch",
  "NewTaskRepositories",
  "NewTaskThreadSettings",
];

/** Params of the draft `Thread` route that selects the fixture project for a draft-flow route. */
export function showcaseDraftSeed(
  ids: ShowcaseFixtureIds & { readonly projectId: string },
): Params {
  return { draft: { environmentId: ids.environmentId, projectId: ids.projectId } };
}

export function showcaseRouteParams(name: string, ids: ShowcaseFixtureIds): Params | null {
  const factory = Object.hasOwn(SHOWCASE_ROUTE_REACH, name) ? SHOWCASE_ROUTE_REACH[name] : null;
  return factory ? factory(ids) : null;
}

/** Same `showcase/surface` route as every other family: `?id=route:<Name>` / `?id=state:<file>`. */
export function showcaseReachLink(scheme: string, surfaceId: string): string {
  return `${scheme}://showcase/surface?id=${encodeURIComponent(surfaceId)}`;
}

/** The route name behind a `route:<Name>` showcase id, or null. */
export function showcaseRouteName(id: string | undefined | null): string | null {
  return id?.startsWith("route:") ? id.slice("route:".length) : null;
}
