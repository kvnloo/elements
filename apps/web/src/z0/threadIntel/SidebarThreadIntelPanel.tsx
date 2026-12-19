import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
  ThreadIntelAskSearchMatch,
  ThreadIntelAskSearchResult,
} from "@t3tools/contracts";
import { looksLikeNaturalLanguageQuery } from "@t3tools/shared/fuzzyThreadSearch";
import { T, useGT, Var } from "gt-react";
import { BotIcon, CompassIcon, Loader2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { findForMessageMatch, openThreadFindOnQuery } from "~/components/chat/threadFindStore";
import { Button } from "~/components/ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { openTopicInsightsDialog } from "./threadIntelDialogState";

export interface SidebarThreadIntelPanelProps {
  readonly query: string;
  readonly environmentId: EnvironmentId | null;
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly instantResultCount: number;
  readonly triggerNonce: number;
  readonly onSelectThread: (ref: ScopedThreadRef) => void;
}

export function SidebarThreadIntelPanel({
  query,
  environmentId,
  projectIds,
  instantResultCount,
  triggerNonce,
  onSelectThread,
}: SidebarThreadIntelPanelProps) {
  const gt = useGT();
  const trimmed = query.trim();
  const canAsk = useAtomValue(serverEnvironment.threadIntelAskSearch.permissionAtom(environmentId));
  const canOpenTopicPm = useAtomValue(
    serverEnvironment.threadIntelTopicInsights.permissionAtom(environmentId),
  );
  const askCommand = useAtomCommand(serverEnvironment.threadIntelAskSearch, {
    reportFailure: false,
  });
  const [pendingQuery, setPendingQuery] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    readonly query: string;
    readonly message: string;
  } | null>(null);
  const [result, setResult] = useState<ThreadIntelAskSearchResult | null>(null);
  const lastTriggeredNonceRef = useRef(triggerNonce);
  const requestSeqRef = useRef(0);
  const searchFailedMessage = gt`AI thread search failed.`;

  const loading = pendingQuery !== null && pendingQuery === trimmed.toLowerCase();
  const visibleResult =
    result && result.query.trim().toLowerCase() === trimmed.toLowerCase() ? result : null;
  const visibleError =
    errorState && errorState.query === trimmed.toLowerCase() ? errorState.message : null;

  const runAskAi = useStableCallback(async () => {
    if (!environmentId || !canAsk || trimmed.length < 2) return;
    const seq = ++requestSeqRef.current;
    const lower = trimmed.toLowerCase();
    setPendingQuery(lower);
    setErrorState(null);
    const outcome = await askCommand({
      environmentId,
      input: {
        query: trimmed,
        ...(projectIds && projectIds.length > 0 ? { projectIds: [...projectIds] } : {}),
        includeSettled: true,
        limit: 8,
      },
    });
    if (seq !== requestSeqRef.current) return;
    setPendingQuery(null);
    if (outcome._tag === "Failure") {
      if (!isAtomCommandInterrupted(outcome)) {
        const failure = squashAtomCommandFailure(outcome);
        setErrorState({
          query: lower,
          message: thrownErrorMessage(failure, m) ?? searchFailedMessage,
        });
      }
      return;
    }
    setResult(outcome.value);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- responds to external search-bar icon / Cmd+Enter trigger nonce by invoking the server RPC
  useEffect(() => {
    if (triggerNonce === lastTriggeredNonceRef.current) return;
    lastTriggeredNonceRef.current = triggerNonce;
    if (trimmed.length >= 2 && environmentId) {
      queueMicrotask(() => {
        void runAskAi();
      });
    }
  }, [triggerNonce, trimmed, environmentId, runAskAi]);

  if (trimmed.length < 2 || !environmentId || !canAsk) return null;

  const emphasizeAi = instantResultCount === 0 || looksLikeNaturalLanguageQuery(trimmed);

  const openMatch = (match: ThreadIntelAskSearchMatch) => {
    const ref = scopeThreadRef(environmentId, match.threadId);
    onSelectThread(ref);
    if (match.messageId && match.snippet) {
      openThreadFindOnQuery(
        scopedThreadKey(ref),
        findForMessageMatch({ snippet: match.snippet, messageId: match.messageId }, trimmed),
      );
    }
  };

  const openPmStudio = (topicOverride?: string | null) => {
    openTopicInsightsDialog({
      topic: topicOverride?.trim() || trimmed,
      environmentId,
      projectIds,
      includeThreadIds: visibleResult?.matches.map((item) => item.threadId),
    });
  };

  return (
    <div
      data-testid="sidebar-thread-intel-panel"
      className="mb-2 flex flex-col gap-1.5 rounded-lg border border-sidebar-border/80 bg-muted/40 p-2 text-xs"
    >
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant={emphasizeAi ? "default" : "outline"}
          disabled={loading}
          onClick={() => void runAskAi()}
          className="flex-1 justify-center"
          data-testid="sidebar-ask-ai-button"
        >
          {loading ? (
            <Loader2Icon className="size-3 animate-spin" />
          ) : (
            <BotIcon className="size-3" />
          )}
          <span className="truncate">{loading ? gt`Asking AI…` : gt`Ask AI to find`}</span>
        </Button>
        {canOpenTopicPm ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => openPmStudio()}
            className="shrink-0"
            title={gt`Pull every thread on this topic for PM consolidation, Diamonds in the Rough, and reprioritization`}
            data-testid="sidebar-topic-pm-button"
          >
            <CompassIcon className="size-3" />
            <span>{gt`Topic PM`}</span>
          </Button>
        ) : null}
      </div>

      {visibleError ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1.5 text-2xs text-destructive">
          {visibleError}
        </div>
      ) : null}

      {visibleResult ? (
        <div className="flex flex-col gap-1.5" data-testid="sidebar-ask-ai-results">
          <div className="flex items-start justify-between gap-1.5 rounded-md bg-background/80 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-medium text-foreground">
                  <BotIcon className="size-2.5 text-primary" />
                  {visibleResult.mode === "llm" ? gt`AI Match` : gt`Fuzzy Fallback`}
                </span>
                {visibleResult.modelLabel ? <span>· {visibleResult.modelLabel}</span> : null}
                <span>{gt`· ${{ count: visibleResult.totalThreadsScanned }} scanned`}</span>
                <span>· {(visibleResult.durationMs / 1000).toFixed(1)}s</span>
              </div>
              <p className="leading-snug text-foreground/90">{visibleResult.answerSummary}</p>
              {visibleResult.fallbackReason ? (
                <p className="mt-0.5 text-3xs text-muted-foreground">
                  {visibleResult.fallbackReason}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label={gt`Dismiss AI search results`}
              onClick={() => setResult(null)}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          </div>

          {visibleResult.matches.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {visibleResult.matches.map((match) => (
                <li key={match.threadId}>
                  <button
                    type="button"
                    onClick={() => openMatch(match)}
                    className="group flex w-full flex-col gap-0.5 rounded-md border border-transparent bg-background/60 px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-background"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="min-w-0 truncate font-medium text-foreground group-hover:text-primary">
                        {match.title}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-0.5 text-3xs font-medium tabular-nums",
                          match.confidence >= 0.8
                            ? "bg-success/15 text-success"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {Math.round(match.confidence * 100)}%
                      </span>
                    </div>
                    <p className="line-clamp-2 text-2xs leading-snug text-muted-foreground">
                      {match.why}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-3xs text-muted-foreground/80">
                      <span className="truncate">{match.projectTitle}</span>
                      <span>·</span>
                      <span className="capitalize">{match.status}</span>
                      {match.linkedPrCount > 0 ? (
                        <>
                          <span>·</span>
                          <span>{gt`${{ count: match.linkedPrCount }} PR`}</span>
                        </>
                      ) : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {canOpenTopicPm && (visibleResult.suggestedTopic || visibleResult.matches.length >= 2) ? (
            <button
              type="button"
              onClick={() => openPmStudio(visibleResult.suggestedTopic)}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-primary/25 bg-primary/10 px-2 py-1.5 text-left text-2xs font-medium text-primary transition-colors hover:bg-primary/15"
            >
              <span className="truncate">
                <T>
                  Consolidate &amp; hunt diamonds for “
                  <Var>{visibleResult.suggestedTopic || trimmed}</Var>”
                </T>
              </span>
              <CompassIcon className="size-3.5 shrink-0" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
