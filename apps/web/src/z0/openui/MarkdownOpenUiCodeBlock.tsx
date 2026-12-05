/* oxlint-disable t3code/no-untranslated-copy -- fork-owned OpenUI ephemeral-cards surface (PR #81); written before these staging rules landed, English-only until it graduates. */
import { lazy, Suspense, useState } from "react";

import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import { usePinnedOpenUiWeb } from "./PinnedOpenUiWeb";
import type { PinnedOpenUiWebKind } from "./pinnedOpenUiWebState";
import { parseSwarmTopologySnapshot, RippleSwarmTopologyCard } from "./RippleSwarmTopologyCard";

const Report = lazy(() =>
  import("./OpenUiReport").then((module) => ({ default: module.OpenUiReport })),
);
const Charts = lazy(() =>
  import("./OpenUiCharts").then((module) => ({ default: module.OpenUiCharts })),
);

/** The versioned fence stays in the normal transcript; v1/swarm render cleanly, v2 boards stream. */
export function MarkdownOpenUiCodeBlock({
  code,
  version,
  isStreaming,
  label,
}: {
  readonly code: string;
  readonly version: 1 | 2;
  readonly isStreaming: boolean;
  readonly label?: string;
}) {
  // Chart boards are the answer itself, so they render card by card while streaming unless the reader chose source.
  const [choice, setChoice] = useState<boolean | null>(null);
  const swarmSnapshot = !isStreaming ? parseSwarmTopologySnapshot(code) : null;
  const kind: PinnedOpenUiWebKind = swarmSnapshot
    ? "z0-swarm"
    : version === 2
      ? "openui-v2"
      : "openui-v1";
  const resolvedLabel =
    label?.trim() ||
    swarmSnapshot?.headline ||
    (version === 2 ? "OpenUI chart board" : "OpenUI report");

  const showReport = choice ?? (version === 2 || swarmSnapshot !== null);
  const Renderer = version === 2 ? Charts : Report;
  const noun = swarmSnapshot ? "swarm" : version === 2 ? "chart" : "report";
  const pinning = usePinnedOpenUiWeb();
  const pinnedMatch = pinning?.scopeState.items.find(
    (item) => item.code === code && item.kind === kind,
  );

  const source = (
    <pre className="max-h-96 overflow-auto p-4 text-xs text-foreground">
      <code>{code}</code>
    </pre>
  );

  return (
    <div
      className="my-3 min-w-0 overflow-hidden rounded-lg border border-border bg-card text-card-foreground"
      data-openui-catalog={kind}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <span className="text-xs text-muted-foreground">
          {swarmSnapshot
            ? `Ripple Swarm · rev ${swarmSnapshot.revision}`
            : `OpenUI Lab · read-only · ${isStreaming ? "receiving" : `version ${version}`}`}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {pinning && !isStreaming ? (
            pinnedMatch ? (
              <button
                type="button"
                aria-label={`Unpin ${resolvedLabel}`}
                onClick={() => pinning.unpin(pinnedMatch.id)}
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                Pinned above composer · Unpin
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Pin ${resolvedLabel} above composer`}
                onClick={() => pinning.pin(code, kind, resolvedLabel)}
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                Pin above composer
              </button>
            )
          ) : null}
          <button
            type="button"
            onClick={() => setChoice(!showReport)}
            aria-pressed={showReport}
            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            {showReport ? "Show source" : `Render ${noun}`}
          </button>
        </div>
      </div>
      {pinnedMatch ? (
        <p className="border-b border-border bg-background px-3 py-1.5 text-xs text-foreground">
          Pinned to input bar · {pinnedMatch.label}
        </p>
      ) : null}
      {showReport ? (
        swarmSnapshot ? (
          <div className="p-2">
            <RippleSwarmTopologyCard snapshot={swarmSnapshot} />
          </div>
        ) : (
          <RenderErrorBoundary
            resetKeys={[code]}
            fallback={
              <>
                <p role="alert" className="p-3 text-sm text-destructive-foreground">
                  {version === 2 ? "Chart" : "Report"} unavailable. Original source:
                </p>
                {source}
              </>
            }
          >
            <Suspense
              fallback={
                <p role="status" className="p-4 text-sm text-muted-foreground">
                  Loading {noun} renderer...
                </p>
              }
            >
              <Renderer code={code} isStreaming={isStreaming} />
            </Suspense>
          </RenderErrorBoundary>
        )
      ) : (
        source
      )}
    </div>
  );
}
