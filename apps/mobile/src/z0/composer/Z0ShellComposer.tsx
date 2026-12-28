/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { scoreFuzzyThreadCandidate } from "@t3tools/shared/fuzzyThreadSearch";

import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "../../features/home/homeThreadList";
import { homeListFilterEnvironments } from "../../features/home/home-list-filter-menu";
import { useHomeListOptions } from "../../features/home/home-list-options";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useWorkspaceState } from "../../state/workspace";
import type { ActiveFilterPill } from "../filters/ActiveFilterStrip";
import { HomeFilterSheet, type FilterFacetOption } from "../filters/HomeFilterSheet";
import {
  countActiveHomeFilters,
  HOME_STATUS_FILTERS,
  harnessDisplayLabel,
  matchesThreadExtraFilters,
  resetHomeExtraFilters,
  resolveThreadHarness,
  setHomeBotFilter,
  setHomeFilterSheetOpen,
  setHomeHarnessFilter,
  setHomeStatusFilter,
  useHomeExtraFilters,
} from "../filters/homeFilterStore";
import { filterHermesConversations, useHermesChats } from "../hermes/useHermesChats";
import { recordThreadMorphOrigin } from "../motion/threadWindowMorph";
import {
  clearAttachedThread,
  closeThreadPreview,
  toggleThreadPreview,
  useAttachedThread,
} from "./attachedThreadStore";
import { AttachedComposer } from "./AttachedComposer";
import { clearActiveSpark, useActiveSpark } from "../sparks/sparkContextStore";
import { resolveMobileThreadIntelScopeTarget } from "../threadIntel/mobileThreadIntelStore";

/**
 * The one permanent composer under every shell page (Dash MainScreen).
 * Owns the bottom-left Filter button + opaque Filter Sheet (Device, Harness, Bot, Status, Project),
 * active filter chip strip, live search sync, shared Mic chord, and 1-tap Send.
 */
export function Z0ShellComposer() {
  const m = useMessages();
  const focused = useIsFocused();
  const navigation = useNavigation();
  const projects = useProjects();
  const threadShells = useVisibleThreadShells();
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const attachedRaw = useAttachedThread();
  const activeSpark = useActiveSpark();
  const extraFilters = useHomeExtraFilters();
  // Mount the filter sheet on first open only: keeps the close animation, skips cold-Home work.
  const [filterSheetMounted, setFilterSheetMounted] = useState(false);
  if (extraFilters.sheetOpen && !filterSheetMounted) setFilterSheetMounted(true);
  const { environments: workspaceEnvironments } = useWorkspaceState();
  const selectDetail = useSelectWorkspaceDetail();
  const environments = homeListFilterEnvironments(workspaceEnvironments);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const { options, setSelectedEnvironmentId, setSelectedProjectKey } =
    useHomeListOptions(availableEnvironmentIds);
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
  const selectedProjectScope = useMemo(
    () => resolveHomeProjectFilterScope(projectScopes, projects, options),
    [options, projectScopes, projects],
  );
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const environmentId =
    options.selectedEnvironmentId ??
    environments.find((environment) => environment.connectionState === "connected")
      ?.environmentId ??
    null;
  const threadIntelConnectedEnvironmentIds = useMemo(
    () =>
      options.selectedEnvironmentId === null
        ? environments
            .filter((environment) => environment.connectionState === "connected")
            .map((environment) => environment.environmentId)
        : environments.some(
              (environment) =>
                environment.environmentId === options.selectedEnvironmentId &&
                environment.connectionState === "connected",
            )
          ? [options.selectedEnvironmentId]
          : [],
    [environments, options.selectedEnvironmentId],
  );
  const threadIntelScope = useMemo(
    () =>
      resolveMobileThreadIntelScopeTarget({
        preferredEnvironmentId: environmentId,
        connectedEnvironmentIds: threadIntelConnectedEnvironmentIds,
        scopedProjectRefs: selectedProjectScope?.projectRefs ?? [],
      }),
    [environmentId, selectedProjectScope, threadIntelConnectedEnvironmentIds],
  );
  const activeEnvLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ??
    "Studio";
  const hermesChats = useHermesChats(environmentId, activeEnvLabel);

  const providersByEnvironmentId = listEnvironments.providersByEnvironmentId;

  const liveAttached = useMemo(() => {
    if (!attachedRaw) return null;
    const match = threadShells.find(
      (candidate) =>
        String(candidate.environmentId) === attachedRaw.environmentId &&
        String(candidate.id) === attachedRaw.threadId,
    );
    if (!match) return attachedRaw;
    const envProviders = providersByEnvironmentId.get(match.environmentId);
    const providerInstanceId = match.runtime?.providerInstanceId ?? match.modelSelection.instanceId;
    const provider = envProviders?.find((candidate) => candidate.instanceId === providerInstanceId);
    const projectMatch = projects.find(
      (candidate) =>
        candidate.environmentId === match.environmentId && candidate.id === match.projectId,
    );
    return {
      ...attachedRaw,
      title: match.title,
      providerDriver: attachedRaw.providerDriver ?? provider?.driver ?? null,
      providerIconUrl: attachedRaw.providerIconUrl ?? provider?.iconUrl ?? null,
      providerName: attachedRaw.providerName ?? provider?.displayName ?? null,
      projectTitle: attachedRaw.projectTitle ?? projectMatch?.title ?? null,
      latestMessageText: match.latestMessageText ?? attachedRaw.latestMessageText ?? null,
    };
  }, [attachedRaw, projects, providersByEnvironmentId, threadShells]);

  const deviceOptions = useMemo<FilterFacetOption[]>(() => {
    const counts = new Map<string, number>();
    for (const thread of threadShells) {
      const id = String(thread.environmentId);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    if (environmentId && hermesChats.conversations.length > 0) {
      const id = String(environmentId);
      counts.set(id, (counts.get(id) ?? 0) + hermesChats.conversations.length);
    }
    return environments.map((env) => ({
      id: String(env.environmentId),
      label: env.label,
      count: counts.get(String(env.environmentId)) ?? 0,
    }));
  }, [environments, threadShells, environmentId, hermesChats.conversations.length]);

  const harnessOptions = useMemo<FilterFacetOption[]>(() => {
    const counts = new Map<string, number>();
    for (const thread of threadShells) {
      const harness = resolveThreadHarness(thread, providersByEnvironmentId);
      counts.set(harness, (counts.get(harness) ?? 0) + 1);
    }
    if (hermesChats.conversations.length > 0) {
      counts.set("hermes", (counts.get("hermes") ?? 0) + hermesChats.conversations.length);
    }
    // Always include Hermes when enabled on any connected environment or already present.
    for (const providers of providersByEnvironmentId.values()) {
      if (providers.some((p) => p.driver === "hermes" && p.enabled) && !counts.has("hermes")) {
        counts.set("hermes", 0);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, count]) => ({
        id,
        label: harnessDisplayLabel(id),
        count,
      }));
  }, [threadShells, providersByEnvironmentId, hermesChats.conversations.length]);

  const botOptions = useMemo<FilterFacetOption[]>(() => {
    const counts = new Map<string, number>();
    for (const conv of hermesChats.conversations) {
      counts.set(conv.profile, (counts.get(conv.profile) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([id, count]) => ({ id, label: id, count }));
  }, [hermesChats.conversations]);

  const projectOptions = useMemo<FilterFacetOption[]>(() => {
    const pickable = pickableProjectGroups(
      sortHomeProjectScopes({
        scopes: projectScopes,
        threads: threadShells,
        pendingTasks: [],
        projectSortOrder: "updated_at",
      }),
    );
    return pickable.map((scope) => {
      const refSet = new Set(
        scope.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
      );
      const count = threadShells.filter((thread) =>
        refSet.has(`${thread.environmentId}:${thread.projectId}`),
      ).length;
      return { id: scope.key, label: scope.title, count };
    });
  }, [projectScopes, threadShells]);

  const matchingThreadCount = useMemo(() => {
    const query = extraFilters.searchQuery.trim().toLowerCase();
    return threadShells.filter((thread) => {
      if (
        options.selectedEnvironmentId !== null &&
        thread.environmentId !== options.selectedEnvironmentId
      ) {
        return false;
      }
      if (
        selectedProjectScope !== null &&
        !selectedProjectScope.projectRefs.some(
          (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
        )
      ) {
        return false;
      }
      if (!matchesThreadExtraFilters(thread, extraFilters, providersByEnvironmentId)) {
        return false;
      }
      if (
        query.length > 0 &&
        !thread.title.toLowerCase().includes(query) &&
        scoreFuzzyThreadCandidate(query, { title: thread.title, branch: thread.branch ?? null }) ===
          null
      ) {
        return false;
      }
      return true;
    }).length;
  }, [
    extraFilters,
    options.selectedEnvironmentId,
    providersByEnvironmentId,
    selectedProjectScope,
    threadShells,
  ]);

  const matchingHermesCount = useMemo(
    () =>
      filterHermesConversations(hermesChats.conversations, {
        searchQuery: extraFilters.searchQuery,
        harness: extraFilters.harness,
        bot: extraFilters.bot,
        status: extraFilters.status,
      }).length,
    [extraFilters, hermesChats.conversations],
  );

  const totalMatchingCount = matchingThreadCount + matchingHermesCount;

  const activeFilterCount = countActiveHomeFilters({
    selectedEnvironmentId: options.selectedEnvironmentId,
    selectedProjectKey,
    harness: extraFilters.harness,
    bot: extraFilters.bot,
    status: extraFilters.status,
  });

  const activeFilterPills = useMemo<ActiveFilterPill[]>(() => {
    const pills: ActiveFilterPill[] = [];
    if (options.selectedEnvironmentId !== null) {
      const env = environments.find((e) => e.environmentId === options.selectedEnvironmentId);
      pills.push({
        id: `device:${options.selectedEnvironmentId}`,
        label: env?.label ?? "Device",
        onRemove: () => setSelectedEnvironmentId(null),
      });
    }
    if (extraFilters.harness !== null) {
      pills.push({
        id: `harness:${extraFilters.harness}`,
        label: harnessDisplayLabel(extraFilters.harness),
        onRemove: () => setHomeHarnessFilter(null),
      });
    }
    if (extraFilters.bot !== null) {
      pills.push({
        id: `bot:${extraFilters.bot}`,
        label: extraFilters.bot,
        onRemove: () => setHomeBotFilter(null),
      });
    }
    if (extraFilters.status !== "all") {
      const statusLabel =
        HOME_STATUS_FILTERS.find((item) => item.id === extraFilters.status)?.label ??
        extraFilters.status;
      pills.push({
        id: `status:${extraFilters.status}`,
        label: statusLabel,
        onRemove: () => setHomeStatusFilter("all"),
      });
    }
    if (selectedProjectScope !== null) {
      pills.push({
        id: `project:${selectedProjectScope.key}`,
        label: selectedProjectScope.title,
        onRemove: () => setSelectedProjectKey(null),
      });
    }
    return pills;
  }, [
    environments,
    extraFilters.bot,
    extraFilters.harness,
    extraFilters.status,
    options.selectedEnvironmentId,
    selectedProjectScope,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
  ]);

  const clearAllFilters = () => {
    setSelectedEnvironmentId(null);
    setSelectedProjectKey(null);
    resetHomeExtraFilters({ keepSearch: true });
  };

  const activeHarnessLabel =
    extraFilters.bot !== null
      ? `${harnessDisplayLabel(extraFilters.harness ?? "hermes")} · ${extraFilters.bot}`
      : extraFilters.harness !== null
        ? harnessDisplayLabel(extraFilters.harness)
        : null;

  if (!focused) return null;
  return (
    <>
      <AttachedComposer
        environmentId={environmentId}
        threadIntelEnvironmentId={threadIntelScope.environmentId}
        threadIntelProjectIds={threadIntelScope.projectIds}
        projects={projects}
        selectedProjectKey={selectedProjectKey}
        attachedThread={liveAttached}
        activeSpark={activeSpark}
        onClearActiveSpark={clearActiveSpark}
        activeFilterCount={activeFilterCount}
        activeFilterPills={activeFilterPills}
        activeHarnessId={extraFilters.harness}
        activeHarnessLabel={activeHarnessLabel}
        onOpenFilters={() => setHomeFilterSheetOpen(true)}
        onClearAllFilters={clearAllFilters}
        onOpenAttached={(target, origin) => {
          closeThreadPreview();
          if (origin) recordThreadMorphOrigin(origin);
          selectDetail({
            name: "Thread",
            params: { environmentId: target.environmentId, threadId: target.threadId },
          });
        }}
        onToggleAttachedPreview={toggleThreadPreview}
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
        onOpenSubmittedThread={(submittedEnvId, submittedThreadId, origin) => {
          if (origin) recordThreadMorphOrigin(origin);
          selectDetail({
            name: "Thread",
            params: { environmentId: submittedEnvId, threadId: submittedThreadId },
          });
        }}
        onOpenNewTask={(draftId, title, origin) => {
          if (origin) recordThreadMorphOrigin(origin);
          selectDetail({ name: "Thread", params: { draft: { draftId, title } } });
        }}
      />
      {filterSheetMounted ? (
        <HomeFilterSheet
          open={extraFilters.sheetOpen}
          totalMatchingCount={totalMatchingCount}
          devices={deviceOptions}
          harnesses={harnessOptions}
          bots={botOptions}
          projects={projectOptions}
          selectedDeviceId={options.selectedEnvironmentId}
          selectedHarness={extraFilters.harness}
          selectedBot={extraFilters.bot}
          selectedStatus={extraFilters.status}
          selectedProjectKey={selectedProjectKey}
          onSelectDevice={setSelectedEnvironmentId}
          onSelectHarness={setHomeHarnessFilter}
          onSelectBot={setHomeBotFilter}
          onSelectStatus={setHomeStatusFilter}
          onSelectProject={setSelectedProjectKey}
          onResetAll={clearAllFilters}
          onClose={() => setHomeFilterSheetOpen(false)}
        />
      ) : null}
    </>
  );
}
