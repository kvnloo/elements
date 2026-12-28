import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ThreadIntelConsolidation,
  ThreadIntelDiamond,
  ThreadIntelHealthSignal,
  ThreadIntelLens,
  ThreadIntelPriority,
  ThreadIntelTopicInsightsResult,
  ThreadIntelTopicThread,
} from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  CombineIcon,
  CompassIcon,
  CopyIcon,
  GemIcon,
  LayersIcon,
  ListChecksIcon,
  Loader2Icon,
  PinIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadActions } from "~/hooks/useThreadActions";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  buildFilteredMasterBrief,
  closeTopicInsightsDialog,
  computeRecommendedPinIds,
  computeRecommendedSettleIds,
  shouldAutoStartTopicInsights,
  useTopicInsightsDialogState,
} from "./threadIntelDialogState";

type StudioTab = "priorities" | "diamonds" | "consolidate" | "threads";

const LENSES: ReadonlyArray<{
  readonly id: ThreadIntelLens;
  readonly label: string;
  readonly hint: string;
}> = [
  { id: "pm_overview", label: msg("PM Overview"), hint: msg("Full synthesis") },
  { id: "diamonds", label: msg("Diamonds"), hint: msg("Overlooked high-leverage gems") },
  { id: "consolidate", label: msg("Consolidate"), hint: msg("Dedupe & merge tracks") },
  {
    id: "reprioritize",
    label: msg("Reprioritize"),
    hint: msg("Ruthless P0/P1/P2 stack-rank"),
  },
];

const HEALTH_STYLE: Readonly<
  Record<ThreadIntelHealthSignal, { readonly label: string; readonly className: string }>
> = {
  on_track: {
    label: msg("On Track"),
    className: "bg-success/15 text-success border-success/30",
  },
  ready_to_consolidate: {
    label: msg("Ready to Consolidate"),
    className: "bg-info/15 text-info border-info/30",
  },
  fragmented: {
    label: msg("Fragmented"),
    className: "bg-warning/15 text-warning border-warning/30",
  },
  stalled: {
    label: msg("Needs Unblocking"),
    className: "bg-destructive/15 text-destructive border-destructive/30",
  },
};

const TIER_BADGE: Readonly<Record<ThreadIntelPriority["tier"], string>> = {
  P0: "bg-destructive/15 text-destructive border-destructive/30",
  P1: "bg-warning/15 text-warning border-warning/30",
  P2: "bg-info/15 text-info border-info/30",
  drop: "bg-muted text-muted-foreground border-border",
};

export function TopicInsightsDialogHost() {
  const { open, request } = useTopicInsightsDialogState();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const effectiveEnvironmentId = request?.environmentId ?? primaryEnvironmentId ?? null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) closeTopicInsightsDialog();
      }}
    >
      <TopicInsightsDialogContent
        key={request?.requestNonce ?? 0}
        open={open}
        environmentId={effectiveEnvironmentId}
        initialTopic={request?.topic ?? ""}
        initialLens={request?.lens ?? "pm_overview"}
        initialProjectIds={request?.projectIds}
        initialIncludeThreadIds={request?.includeThreadIds}
      />
    </Dialog>
  );
}

function TopicInsightsDialogContent(props: {
  readonly open: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly initialTopic: string;
  readonly initialLens: ThreadIntelLens;
  readonly initialProjectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly initialIncludeThreadIds?: ReadonlyArray<ThreadId> | undefined;
}) {
  const router = useRouter();
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { pinThread, settleThread } = useThreadActions();
  const { copyToClipboard } = useCopyToClipboard();
  const gt = useGT();
  const messages = useMessages();
  const canRunInsights = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(props.environmentId),
  );
  const runInsightsCmd = useAtomCommand(serverEnvironment.threadIntelTopicInsights, {
    reportFailure: false,
  });
  const analyzeFailedMessage = gt`Failed to analyze topic threads.`;
  const noProjectTitle = gt`No project available`;
  const noProjectDescription = gt`Add or select a project to launch a consolidated thread.`;

  const [topic, setTopic] = useState(props.initialTopic);
  const [lens, setLens] = useState<ThreadIntelLens>(props.initialLens);
  const [includeSettled, setIncludeSettled] = useState(true);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>(
    props.initialLens === "diamonds"
      ? "diamonds"
      : props.initialLens === "consolidate"
        ? "consolidate"
        : "priorities",
  );
  const canAutoStart = shouldAutoStartTopicInsights({
    open: props.open,
    topic: props.initialTopic,
    environmentId: props.environmentId,
    canRunInsights,
  });
  const [loading, setLoading] = useState(canAutoStart);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ThreadIntelTopicInsightsResult | null>(null);
  const [selectedThreadIds, setSelectedThreadIds] = useState<ReadonlySet<string>>(new Set());
  const [excludedThreadIds, setExcludedThreadIds] = useState<ReadonlySet<string>>(new Set());
  const [settledFeedbackIds, setSettledFeedbackIds] = useState<ReadonlySet<string>>(new Set());
  const [pinnedFeedbackIds, setPinnedFeedbackIds] = useState<ReadonlySet<string>>(new Set());
  const seqRef = useRef(0);
  const autoStartedRef = useRef(false);

  const executeAnalysis = useStableCallback(
    async (opts: {
      readonly topicText: string;
      readonly nextLens: ThreadIntelLens;
      readonly nextIncludeSettled: boolean;
      readonly nextIncludeArchived: boolean;
      readonly includeIds?: ReadonlyArray<ThreadId> | undefined;
      readonly excludeIds?: ReadonlyArray<ThreadId> | undefined;
    }) => {
      const cleanTopic = opts.topicText.trim();
      if (!props.environmentId || !canRunInsights || cleanTopic.length < 2) return;
      const seq = ++seqRef.current;
      setLoading(true);
      setError(null);
      const outcome = await runInsightsCmd({
        environmentId: props.environmentId,
        input: {
          topic: cleanTopic,
          lens: opts.nextLens,
          includeSettled: opts.nextIncludeSettled,
          includeArchived: opts.nextIncludeArchived,
          ...(props.initialProjectIds && props.initialProjectIds.length > 0
            ? { projectIds: [...props.initialProjectIds] }
            : {}),
          ...(opts.includeIds && opts.includeIds.length > 0
            ? { includeThreadIds: [...opts.includeIds] }
            : {}),
          ...(opts.excludeIds && opts.excludeIds.length > 0
            ? { excludeThreadIds: [...opts.excludeIds] }
            : {}),
        },
      });
      if (seq !== seqRef.current) return;
      setLoading(false);
      if (outcome._tag === "Failure") {
        if (!isAtomCommandInterrupted(outcome)) {
          const failure = squashAtomCommandFailure(outcome);
          setError(thrownErrorMessage(failure, m) ?? analyzeFailedMessage);
        }
        return;
      }
      setResult(outcome.value);
      setSelectedThreadIds(new Set(outcome.value.threads.map((t) => t.threadId)));
      if (opts.nextLens === "diamonds") setActiveTab("diamonds");
      else if (opts.nextLens === "consolidate") setActiveTab("consolidate");
      else setActiveTab("priorities");
    },
  );

  const runInitialAnalysis = useStableCallback(() => {
    if (seqRef.current > 0) return;
    if (topic.trim().length < 2 || !props.environmentId || !canRunInsights) {
      setLoading(false);
      return;
    }
    void executeAnalysis({
      topicText: topic,
      nextLens: lens,
      nextIncludeSettled: includeSettled,
      nextIncludeArchived: includeArchived,
      includeIds: props.initialIncludeThreadIds,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- launches the initial topic insights RPC once when a keyed dialog session opens, and clears eager loading if permission revokes before start
  useEffect(() => {
    if (!canAutoStart) {
      if (seqRef.current === 0) {
        setLoading(false);
      }
      return;
    }
    if (autoStartedRef.current || seqRef.current > 0) {
      return;
    }
    let cancelled = false;
    let started = false;
    autoStartedRef.current = true;
    queueMicrotask(() => {
      if (cancelled || seqRef.current > 0) return;
      started = true;
      runInitialAnalysis();
    });
    return () => {
      cancelled = true;
      if (!started && seqRef.current === 0) {
        autoStartedRef.current = false;
      }
    };
  }, [canAutoStart, runInitialAnalysis]);

  const threadById = new Map<string, ThreadIntelTopicThread>(
    (result?.threads ?? []).map((t) => [t.threadId, t]),
  );

  const selectedCount = selectedThreadIds.size;
  const totalCount = result?.threads.length ?? 0;
  const hasContextEdits = totalCount > 0 && selectedCount < totalCount;

  const recommendedPinIds = computeRecommendedPinIds({
    result,
    selectedThreadIds,
    pinnedFeedbackIds,
  });

  const recommendedSettleIds = computeRecommendedSettleIds({
    result,
    selectedThreadIds,
    settledFeedbackIds,
  });

  const navigateToThread = (threadId: ThreadId) => {
    if (!props.environmentId) return;
    const ref = scopeThreadRef(props.environmentId, threadId);
    closeTopicInsightsDialog();
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(ref),
    });
  };

  const resolveProjectForThreads = (threadIds: ReadonlyArray<ThreadId>) => {
    if (props.environmentId) {
      for (const id of threadIds) {
        const found = threadById.get(id);
        if (found) return scopeProjectRef(props.environmentId, found.projectId);
      }
      const first = result?.threads[0];
      if (first) return scopeProjectRef(props.environmentId, first.projectId);
    }
    return defaultProjectRef;
  };

  const launchNewThreadWithPrompt = async (prompt: string, threadIds: ReadonlyArray<ThreadId>) => {
    const projectRef = resolveProjectForThreads(threadIds);
    if (!projectRef) {
      toastManager.add({
        type: "warning",
        title: noProjectTitle,
        description: noProjectDescription,
      });
      return;
    }
    closeTopicInsightsDialog();
    await handleNewThread(projectRef, { prompt });
  };

  const handlePinIds = async (ids: ReadonlyArray<ThreadId>) => {
    if (!props.environmentId || ids.length === 0) return;
    let count = 0;
    const nextPinned = new Set(pinnedFeedbackIds);
    for (const id of ids) {
      const outcome = await pinThread(scopeThreadRef(props.environmentId, id));
      if (outcome._tag === "Success") {
        count += 1;
        nextPinned.add(id);
      }
    }
    setPinnedFeedbackIds(nextPinned);
    if (count > 0) {
      toastManager.add({
        type: "success",
        title: gt`${plural(
          { count },
          {
            one: part`Pinned ${{ count }} priority thread`,
            other: part`Pinned ${{ count }} priority threads`,
          },
        )}`,
      });
    }
  };

  const handleSettleIds = async (ids: ReadonlyArray<ThreadId>) => {
    if (!props.environmentId || ids.length === 0) return;
    let count = 0;
    const nextSettled = new Set(settledFeedbackIds);
    for (const id of ids) {
      const outcome = await settleThread(scopeThreadRef(props.environmentId, id));
      if (outcome._tag === "Success") {
        count += 1;
        nextSettled.add(id);
      }
    }
    setSettledFeedbackIds(nextSettled);
    if (count > 0) {
      toastManager.add({
        type: "success",
        title: gt`${plural(
          { count },
          { one: part`Settled ${{ count }} thread`, other: part`Settled ${{ count }} threads` },
        )}`,
      });
    }
  };

  const toggleThreadContext = (threadId: string) => {
    setSelectedThreadIds((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  };

  const resolveExcludeIdsForTopic = (nextTopic: string): ReadonlyArray<ThreadId> | undefined => {
    if (result !== null && nextTopic.trim().toLowerCase() === result.topic.trim().toLowerCase()) {
      return [...excludedThreadIds] as ThreadId[];
    }
    if (excludedThreadIds.size > 0) {
      setExcludedThreadIds(new Set());
    }
    return undefined;
  };

  const handleResynthesizeWithSelected = () => {
    if (!result) return;
    const nextExcluded = new Set(excludedThreadIds);
    for (const t of result.threads) {
      if (!selectedThreadIds.has(t.threadId)) {
        nextExcluded.add(t.threadId);
      }
    }
    setExcludedThreadIds(nextExcluded);
    const keepIds = result.threads
      .filter((t) => selectedThreadIds.has(t.threadId))
      .map((t) => t.threadId);
    void executeAnalysis({
      topicText: topic,
      nextLens: lens,
      nextIncludeSettled: includeSettled,
      nextIncludeArchived: includeArchived,
      includeIds: keepIds,
      excludeIds: [...nextExcluded] as ThreadId[],
    });
  };

  const handleCopyBrief = () => {
    if (!result) return;
    const brief = buildFilteredMasterBrief(result, selectedThreadIds);
    copyToClipboard(brief, undefined);
    toastManager.add({
      type: "success",
      title: gt`${plural(
        { count: selectedCount },
        {
          one: part`Copied consolidated brief (${{ count: selectedCount }} thread)`,
          other: part`Copied consolidated brief (${{ count: selectedCount }} threads)`,
        },
      )}`,
    });
  };

  const renderThreadPills = (ids: ReadonlyArray<ThreadId>) => {
    if (ids.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ids.map((id) => {
          const item = threadById.get(id);
          return (
            <button
              key={id}
              type="button"
              onClick={() => navigateToThread(id)}
              className="inline-flex max-w-60 items-center gap-1 rounded-md border border-border/80 bg-muted/60 px-2 py-0.5 text-2xs text-foreground transition-colors hover:border-primary/40 hover:bg-muted"
            >
              <span className="truncate">{item?.title ?? id}</span>
              <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <DialogPopup
      className="flex max-h-[88vh] w-[min(58rem,94vw)] max-w-none flex-col overflow-hidden"
      data-testid="topic-insights-dialog"
    >
      <DialogHeader>
        <div className="flex items-center gap-2">
          <span className="inline-flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CompassIcon className="size-4" />
          </span>
          <div>
            <DialogTitle>
              <T>Topic PM &amp; Diamonds Studio</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Consolidate threads, surface overlooked diamonds in the rough, manipulate context,
                and reprioritize into flow.
              </T>
            </DialogDescription>
            {canRunInsights ? null : (
              <p className="mt-1 text-xs text-muted-foreground">
                <T>This connection cannot run AI analysis on this environment.</T>
              </p>
            )}
          </div>
        </div>

        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setExcludedThreadIds(new Set());
            void executeAnalysis({
              topicText: topic,
              nextLens: lens,
              nextIncludeSettled: includeSettled,
              nextIncludeArchived: includeArchived,
            });
          }}
        >
          <Input
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder={gt`Topic or theme (e.g. mobile search UX, token savings, voice orb)…`}
            className="min-w-60 flex-1"
            data-testid="topic-insights-input"
          />
          <Button
            type="submit"
            size="sm"
            disabled={loading || topic.trim().length < 2 || !props.environmentId || !canRunInsights}
          >
            {loading ? (
              <Loader2Icon className="size-3.5 animate-spin" />
            ) : (
              <BotIcon className="size-3.5" />
            )}
            <span>
              {loading ? gt`Synthesizing…` : gt({ context: "verb, runs analysis" })`Analyze`}
            </span>
          </Button>
        </form>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {LENSES.map((option) => (
              <Tooltip key={option.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => {
                        setLens(option.id);
                        if (topic.trim().length >= 2 && props.environmentId) {
                          void executeAnalysis({
                            topicText: topic,
                            nextLens: option.id,
                            nextIncludeSettled: includeSettled,
                            nextIncludeArchived: includeArchived,
                            excludeIds: resolveExcludeIdsForTopic(topic),
                          });
                        }
                      }}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-2xs font-medium transition-colors",
                        lens === option.id
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border/70 bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {messages(option.label)}
                    </button>
                  }
                />
                <TooltipPopup side="bottom">{messages(option.hint)}</TooltipPopup>
              </Tooltip>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-2xs text-muted-foreground">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <Checkbox
                checked={includeSettled}
                onCheckedChange={(checked) => {
                  const next = Boolean(checked);
                  setIncludeSettled(next);
                  if (result) {
                    void executeAnalysis({
                      topicText: topic,
                      nextLens: lens,
                      nextIncludeSettled: next,
                      nextIncludeArchived: includeArchived,
                      excludeIds: resolveExcludeIdsForTopic(topic),
                    });
                  }
                }}
              />
              <span>{gt({ context: "filter, include settled threads" })`Settled`}</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <Checkbox
                checked={includeArchived}
                onCheckedChange={(checked) => {
                  const next = Boolean(checked);
                  setIncludeArchived(next);
                  if (result) {
                    void executeAnalysis({
                      topicText: topic,
                      nextLens: lens,
                      nextIncludeSettled: includeSettled,
                      nextIncludeArchived: next,
                      excludeIds: resolveExcludeIdsForTopic(topic),
                    });
                  }
                }}
              />
              <span>{gt({ context: "filter, include archived threads" })`Archived`}</span>
            </label>
            {hasContextEdits ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={loading || selectedCount === 0}
                onClick={handleResynthesizeWithSelected}
              >
                <RefreshCwIcon className="size-3" />
                <span>{gt`Re-synthesize (${{ count: selectedCount }})`}</span>
              </Button>
            ) : null}
          </div>
        </div>
      </DialogHeader>

      <DialogPanel className="min-h-80 flex-1">
        <div className="space-y-4">
          {error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
              {error}
            </div>
          ) : null}

          {loading && !result ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
              <Loader2Icon className="size-6 animate-spin text-primary" />
              <span>
                <T>
                  Pulling every thread related to “<Var>{topic}</Var>” and hunting diamonds…
                </T>
              </span>
            </div>
          ) : null}

          {!loading && !result && !error ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-muted-foreground">
              <CompassIcon className="size-8 text-muted-foreground/60" />
              <p className="max-w-md">
                <T>
                  Enter any topic above to pull every related conversation, spot overlooked diamonds
                  in the rough, settle duplicates, and launch a unified next priority.
                </T>
              </p>
            </div>
          ) : null}

          {result ? (
            <>
              <div className="rounded-xl border border-border bg-card/80 p-3.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-2xs font-semibold",
                        HEALTH_STYLE[result.healthSignal].className,
                      )}
                    >
                      {messages(HEALTH_STYLE[result.healthSignal].label)}
                    </span>
                    <span className="text-2xs text-muted-foreground">
                      {gt`${{ selected: selectedCount }} / ${{ total: result.threads.length }} threads in context · ${{ scanned: result.totalThreadsScanned }} scanned`}
                      {" · "}
                      {result.modelLabel ?? gt`Heuristic fallback`}
                      {" · "}
                      {(result.durationMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-foreground">{result.executiveSummary}</p>
                {result.fallbackReason ? (
                  <p className="mt-1.5 text-2xs text-muted-foreground">{result.fallbackReason}</p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1 border-b border-border/70 pb-2">
                {(
                  [
                    {
                      id: "priorities",
                      label: gt`Priorities`,
                      count: result.priorities.length,
                      icon: ListChecksIcon,
                    },
                    {
                      id: "diamonds",
                      label: gt`Diamonds`,
                      count: result.diamonds.length,
                      icon: GemIcon,
                    },
                    {
                      id: "consolidate",
                      label: gt({ context: "tab, merge duplicate threads" })`Consolidate`,
                      count: result.consolidations.length,
                      icon: CombineIcon,
                    },
                    {
                      id: "threads",
                      label: gt`Context Pool`,
                      count: result.threads.length,
                      icon: LayersIcon,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                        activeTab === tab.id
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5" />
                      <span>{tab.label}</span>
                      <span className="rounded-full bg-background/80 px-1.5 text-3xs tabular-nums text-muted-foreground">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeTab === "priorities" ? (
                <div className="space-y-3">
                  {result.priorities.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      <T>No priority items returned for this scope.</T>
                    </p>
                  ) : (
                    result.priorities.map((item) => (
                      <div
                        key={`${item.rank}-${item.title}`}
                        className="rounded-xl border border-border/80 bg-card/60 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              className={cn(
                                "inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-2xs font-bold",
                                TIER_BADGE[item.tier],
                              )}
                            >
                              {item.tier}
                            </span>
                            <h4 className="min-w-0 text-sm font-semibold text-foreground">
                              {item.title}
                            </h4>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.threadIds.length > 0 ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => void handlePinIds(item.threadIds)}
                              >
                                <PinIcon className="size-3" />
                                <span>{gt({ context: "button, pin threads" })`Pin`}</span>
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="xs"
                              variant="default"
                              onClick={() =>
                                void launchNewThreadWithPrompt(item.suggestedPrompt, item.threadIds)
                              }
                            >
                              <ArrowUpRightIcon className="size-3" />
                              <span>{gt`Launch next step`}</span>
                            </Button>
                          </div>
                        </div>
                        <p className="mt-1.5 text-xs text-foreground/90">{item.nextStep}</p>
                        <p className="mt-1 text-2xs text-muted-foreground">
                          {gt`Why now: ${{ reason: item.whyNow }}`}
                        </p>
                        {renderThreadPills(item.threadIds)}
                      </div>
                    ))
                  )}

                  {result.decisionsNeeded.length > 0 ? (
                    <div className="space-y-2 pt-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        <T>Decisions Needed</T>
                      </h4>
                      {result.decisionsNeeded.map((decision) => (
                        <div
                          key={decision.question}
                          className="rounded-xl border border-warning/30 bg-warning/10 p-3"
                        >
                          <p className="text-xs font-medium text-foreground">{decision.question}</p>
                          {decision.options.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {decision.options.map((opt) => (
                                <Button
                                  key={opt}
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  onClick={() =>
                                    void launchNewThreadWithPrompt(
                                      `Decision for "${result.topic}": ${decision.question}\nChosen direction: ${opt}\nContext threads: ${decision.threadIds.join(", ")}\n\nImplement and align the active threads with this choice.`,
                                      decision.threadIds,
                                    )
                                  }
                                >
                                  {gt`Choose: ${{ option: opt }}`}
                                </Button>
                              ))}
                            </div>
                          ) : null}
                          {renderThreadPills(decision.threadIds)}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === "diamonds" ? (
                <div className="space-y-3">
                  {result.diamonds.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      <T>
                        No overlooked diamonds surfaced yet. Try switching the focus lens to{" "}
                        <strong>Diamonds</strong>.
                      </T>
                    </p>
                  ) : (
                    result.diamonds.map((diamond: ThreadIntelDiamond) => (
                      <div
                        key={diamond.id}
                        className="rounded-xl border border-warning/35 bg-card/70 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-2xs font-bold tabular-nums text-warning">
                              <GemIcon className="size-3" />
                              {diamond.leverageScore.toFixed(1)}/10
                            </span>
                            <h4 className="text-sm font-semibold text-foreground">
                              {diamond.title}
                            </h4>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                              {gt`${{ effort: diamond.effort }} effort`}
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                              {diamond.state.replace(/_/g, " ")}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="xs"
                            variant="default"
                            onClick={() =>
                              void launchNewThreadWithPrompt(
                                diamond.suggestedPrompt,
                                diamond.sourceThreadIds,
                              )
                            }
                            className="shrink-0"
                          >
                            <GemIcon className="size-3" />
                            <span>{gt`Build diamond`}</span>
                          </Button>
                        </div>
                        <p className="mt-1.5 text-xs text-foreground/90">{diamond.summary}</p>
                        {diamond.evidenceQuote ? (
                          <blockquote className="mt-2 border-l-2 border-warning/50 pl-2.5 text-2xs italic text-muted-foreground">
                            {diamond.evidenceQuote}
                          </blockquote>
                        ) : null}
                        {renderThreadPills(diamond.sourceThreadIds)}
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {activeTab === "consolidate" ? (
                <div className="space-y-3">
                  {result.consolidations.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      <T>No duplicate or overlapping clusters detected in this topic.</T>
                    </p>
                  ) : (
                    result.consolidations.map((cluster: ThreadIntelConsolidation) => (
                      <div
                        key={cluster.id}
                        className="rounded-xl border border-border/80 bg-card/70 p-3.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <h4 className="text-sm font-semibold text-foreground">
                              {cluster.title}
                            </h4>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {cluster.rationale}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {cluster.settleThreadIds.length > 0 ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => void handleSettleIds(cluster.settleThreadIds)}
                              >
                                <CheckIcon className="size-3" />
                                <span>
                                  {gt`${plural(
                                    { count: cluster.settleThreadIds.length },
                                    {
                                      one: part`Settle ${{ count: cluster.settleThreadIds.length }} dupe`,
                                      other: part`Settle ${{ count: cluster.settleThreadIds.length }} dupes`,
                                    },
                                  )}`}
                                </span>
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="xs"
                              variant="default"
                              onClick={() =>
                                void launchNewThreadWithPrompt(
                                  cluster.consolidatedPrompt,
                                  cluster.threadIds,
                                )
                              }
                            >
                              <CombineIcon className="size-3" />
                              <span>{gt`Consolidate into new thread`}</span>
                            </Button>
                          </div>
                        </div>
                        {renderThreadPills(cluster.threadIds)}
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {activeTab === "threads" ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-2xs text-muted-foreground">
                    <span>
                      <T>
                        Toggle threads to shape the context brief or re-synthesize without noisy
                        threads.
                      </T>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="underline hover:text-foreground"
                        onClick={() =>
                          setSelectedThreadIds(new Set(result.threads.map((t) => t.threadId)))
                        }
                      >
                        <T>Select all</T>
                      </button>
                      <button
                        type="button"
                        className="underline hover:text-foreground"
                        onClick={() =>
                          setSelectedThreadIds(
                            new Set(
                              result.threads
                                .filter((t) => t.relevance === "core")
                                .map((t) => t.threadId),
                            ),
                          )
                        }
                      >
                        <T>Core only</T>
                      </button>
                    </div>
                  </div>

                  {result.threads.map((thread) => {
                    const included = selectedThreadIds.has(thread.threadId);
                    const isSettledNow =
                      thread.status === "settled" || settledFeedbackIds.has(thread.threadId);
                    const isPinnedNow = thread.pinned || pinnedFeedbackIds.has(thread.threadId);
                    return (
                      <div
                        key={thread.threadId}
                        className={cn(
                          "flex items-start gap-2.5 rounded-xl border p-3 transition-opacity",
                          included
                            ? "border-border/80 bg-card/70"
                            : "border-border/40 bg-muted/20 opacity-60",
                        )}
                      >
                        <div className="pt-0.5">
                          <Checkbox
                            checked={included}
                            onCheckedChange={() => toggleThreadContext(thread.threadId)}
                            aria-label={gt`Include ${{ title: thread.title }} in context`}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => navigateToThread(thread.threadId)}
                              className="truncate text-left text-xs font-semibold text-foreground hover:text-primary hover:underline"
                            >
                              {thread.title}
                            </button>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                              {thread.relevance}
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                              {thread.workState.replace(/_/g, " ")}
                            </span>
                            {thread.openPrCount > 0 ? (
                              <span className="rounded bg-info/15 px-1.5 py-0.5 text-3xs text-info">
                                {gt`${{ count: thread.openPrCount }} open PR`}
                              </span>
                            ) : null}
                            {thread.mergedPrCount > 0 ? (
                              <span className="rounded bg-success/15 px-1.5 py-0.5 text-3xs text-success">
                                {gt`${{ count: thread.mergedPrCount }} merged`}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-foreground/85">
                            {thread.oneLineTakeaway}
                          </p>
                          <p className="mt-0.5 text-2xs text-muted-foreground">
                            <T>
                              PM recommendation:{" "}
                              <span className="font-medium text-foreground">
                                <Var>{thread.recommendedAction.replace(/_/g, " ")}</Var>
                              </span>
                              : <Var>{thread.recommendedReason}</Var>
                            </T>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!isPinnedNow ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              title={gt`Pin thread`}
                              onClick={() => void handlePinIds([thread.threadId])}
                            >
                              <PinIcon className="size-3" />
                            </Button>
                          ) : null}
                          {!isSettledNow ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              title={gt`Settle thread`}
                              onClick={() => void handleSettleIds([thread.threadId])}
                            >
                              <CheckIcon className="size-3" />
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => navigateToThread(thread.threadId)}
                          >
                            <T>Open</T>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </DialogPanel>

      {result ? (
        <DialogFooter>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {recommendedPinIds.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void handlePinIds(recommendedPinIds)}
                >
                  <PinIcon className="size-3" />
                  <span>{gt`Pin P0s (${{ count: recommendedPinIds.length }})`}</span>
                </Button>
              ) : null}
              {recommendedSettleIds.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void handleSettleIds(recommendedSettleIds)}
                >
                  <CheckIcon className="size-3" />
                  <span>{gt`Settle dupes (${{ count: recommendedSettleIds.length }})`}</span>
                </Button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={selectedCount === 0}
                onClick={handleCopyBrief}
              >
                <CopyIcon className="size-3" />
                <span>{gt`Copy brief`}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={selectedCount === 0}
                onClick={() =>
                  void launchNewThreadWithPrompt(
                    buildFilteredMasterBrief(result, selectedThreadIds),
                    [...selectedThreadIds] as ThreadId[],
                  )
                }
                data-testid="launch-master-thread-button"
              >
                <ArrowUpRightIcon className="size-3.5" />
                <span>{gt`Launch Master Thread (${{ count: selectedCount }})`}</span>
              </Button>
            </div>
          </div>
        </DialogFooter>
      ) : null}
    </DialogPopup>
  );
}
