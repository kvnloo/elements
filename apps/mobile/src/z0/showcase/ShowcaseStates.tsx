/* oxlint-disable t3code/no-untranslated-copy -- dev/E2E-only surface gated by EXPO_PUBLIC_SHOWCASE; English-only. */
import type { ReactNode } from "react";
import { Text as RNText } from "react-native";

import { LoadingScreen } from "../../components/LoadingScreen";
import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { WorkspaceFilePreviewError } from "../../features/files/WorkspaceFilePreviewError";
import { WorkspaceEmptyDetail } from "../../features/layout/WorkspaceEmptyDetail";
import { WorkspaceListEmptyDetail } from "../../features/layout/workspace/WorkspaceListEmptyDetail";
import { PullRequestOverviewLoading } from "../../features/pull-requests/PullRequestOverviewLoading";
import { ComposerErrorNotice } from "../../features/threads/ComposerErrorNotice";

const noop = () => undefined;

function Throws(): ReactNode {
  throw new Error("Showcase render failure");
}

const PR_SUMMARY = {
  number: 1,
  title: "Showcase pull request",
  baseBranch: "main",
  mergeability: "mergeable",
  checksState: "passing",
  reviewDecision: null,
  labels: [],
};
const PR_PARAMS = {
  environmentId: "showcase",
  projectId: "showcase-project",
  repository: "t3tools/showcase",
  number: 1,
};
const PR_STACK = { layers: [], base: "main", status: "idle" };

/** Each state surface renders its real component with mock props; keyed by the surfaces.json id. */
export const SHOWCASE_STATE_RENDERERS: Readonly<Record<string, () => ReactNode>> = {
  "state:components/LoadingScreen.tsx": () => <LoadingScreen message="Loading threads" embedded />,
  "state:components/RenderErrorBoundary.tsx": () => (
    <RenderErrorBoundary
      renderFallback={({ details, retry }) => (
        <RNText onPress={retry}>{`Render failed: ${details}`}</RNText>
      )}
    >
      <Throws />
    </RenderErrorBoundary>
  ),
  "state:components/ui/EmptyState.tsx": () => (
    <EmptyState title="No threads yet" detail="Start a task and it will show up here." />
  ),
  "state:components/ui/ErrorBanner.tsx": () => <ErrorBanner message="Could not reach the host." />,
  "state:components/ui/LoadingStrip.tsx": () => <LoadingStrip progress={0.4} />,
  "state:features/files/WorkspaceFilePreviewError.tsx": () => (
    <WorkspaceFilePreviewError environmentId={null} reason="failed" onRetry={noop} />
  ),
  "state:features/layout/WorkspaceEmptyDetail.tsx": () => (
    <WorkspaceEmptyDetail onStartNewTask={noop} onAddConnection={noop} />
  ),
  "state:features/layout/workspace/WorkspaceListEmptyDetail.tsx": () => (
    <WorkspaceListEmptyDetail hasConnections onAddConnection={noop} onStartNewTask={noop} />
  ),
  "state:features/pull-requests/PullRequestOverviewLoading.tsx": () => (
    <PullRequestOverviewLoading
      summary={PR_SUMMARY as never}
      params={PR_PARAMS}
      stack={PR_STACK as never}
    />
  ),
  "state:features/threads/ComposerErrorNotice.tsx": () => (
    <ComposerErrorNotice message="Message failed to send." onDismiss={noop} />
  ),
};
