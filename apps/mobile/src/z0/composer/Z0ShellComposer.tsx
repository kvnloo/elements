import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";

import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
} from "../../features/home/homeThreadList";
import { homeListFilterEnvironments } from "../../features/home/home-list-filter-menu";
import { useHomeListOptions } from "../../features/home/home-list-options";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useWorkspaceState } from "../../state/workspace";
import { recordThreadMorphOrigin } from "../motion/threadWindowMorph";
import { clearAttachedThread, useAttachedThread } from "./attachedThreadStore";
import { AttachedComposer } from "./AttachedComposer";

/**
 * The one permanent composer under every shell page (Dash MainScreen). It follows the thread
 * list's environment and project filters and tracks the last opened thread when attached. While a
 * Thread route covers the shell this renders nothing, so the thread's own composer is the only
 * one on screen.
 */
export function Z0ShellComposer() {
  const m = useMessages();
  const focused = useIsFocused();
  const navigation = useNavigation();
  const projects = useProjects();
  const threadShells = useVisibleThreadShells();
  const attachedRaw = useAttachedThread();
  const { environments: workspaceEnvironments } = useWorkspaceState();
  const selectDetail = useSelectWorkspaceDetail();
  const environments = homeListFilterEnvironments(workspaceEnvironments);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const { options } = useHomeListOptions(availableEnvironmentIds);
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: options.selectedEnvironmentId,
          projectGroupingMode: options.projectGroupingMode,
        },
        m,
      ),
    [options.projectGroupingMode, options.selectedEnvironmentId, projects, m],
  );
  const selectedProjectKey =
    resolveHomeProjectFilterScope(projectScopes, projects, options)?.key ?? null;
  // The composer follows the list's environment filter, else the first connected one.
  const environmentId =
    options.selectedEnvironmentId ??
    environments.find((environment) => environment.connectionState === "connected")
      ?.environmentId ??
    null;

  const liveAttached = useMemo(() => {
    if (!attachedRaw) return null;
    const match = threadShells.find(
      (candidate) =>
        String(candidate.environmentId) === attachedRaw.environmentId &&
        String(candidate.id) === attachedRaw.threadId,
    );
    return match ? { ...attachedRaw, title: match.title } : attachedRaw;
  }, [attachedRaw, threadShells]);

  if (!focused) return null;
  return (
    <AttachedComposer
      environmentId={environmentId}
      projects={projects}
      selectedProjectKey={selectedProjectKey}
      attachedThread={liveAttached}
      onOpenAttached={(target, origin) => {
        if (origin) recordThreadMorphOrigin(origin);
        selectDetail({
          name: "Thread",
          params: { environmentId: target.environmentId, threadId: target.threadId },
        });
      }}
      onDetachAttached={clearAttachedThread}
      onOpenVoice={() =>
        navigation.navigate(
          "Z0Call",
          liveAttached
            ? {
                environmentId: liveAttached.environmentId,
                threadId: liveAttached.threadId,
              }
            : undefined,
        )
      }
      onOpenNewTask={(draftId, title, origin) => {
        if (origin) recordThreadMorphOrigin(origin);
        selectDetail({ name: "Thread", params: { draft: { draftId, title } } });
      }}
    />
  );
}
