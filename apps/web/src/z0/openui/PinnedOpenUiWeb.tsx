/* oxlint-disable t3code/no-untranslated-copy -- fork-owned Pinned Ephemeral Dock (Dash #778 web parity); English-only until graduation. */
import { createContext, lazy, Suspense, useContext, useReducer, type ReactNode } from "react";

import { RenderErrorBoundary } from "../../components/RenderErrorBoundary";
import {
  createPinnedOpenUiWebState,
  pinnedOpenUiWebReducer,
  selectPinnedScopeState,
  type PinnedOpenUiWebItem,
  type PinnedOpenUiWebKind,
  type PinnedOpenUiWebScopeState,
} from "./pinnedOpenUiWebState";
import { parseSwarmTopologySnapshot, RippleSwarmTopologyCard } from "./RippleSwarmTopologyCard";

const OpenUiReportLazy = lazy(() =>
  import("./OpenUiReport").then((module) => ({ default: module.OpenUiReport })),
);
const OpenUiChartsLazy = lazy(() =>
  import("./OpenUiCharts").then((module) => ({ default: module.OpenUiCharts })),
);

export interface PinnedOpenUiWebActions {
  readonly scopeKey: string;
  readonly scopeState: PinnedOpenUiWebScopeState;
  readonly pin: (code: string, kind: PinnedOpenUiWebKind, label?: string) => void;
  readonly toggle: (id: number) => void;
  readonly expand: (id: number) => void;
  readonly collapse: () => void;
  readonly unpin: (id: number) => void;
}

const PinnedOpenUiWebContext = createContext<PinnedOpenUiWebActions | null>(null);

export function PinnedOpenUiWebProvider({
  scopeKey,
  children,
}: {
  readonly scopeKey: string;
  readonly children: ReactNode;
}) {
  const [state, dispatch] = useReducer(
    pinnedOpenUiWebReducer,
    undefined,
    createPinnedOpenUiWebState,
  );
  const scopeState = selectPinnedScopeState(state, scopeKey);

  return (
    <PinnedOpenUiWebContext
      value={{
        scopeKey,
        scopeState,
        pin: (code, kind, label) => dispatch({ type: "pin", scopeKey, code, kind, label }),
        toggle: (id) => dispatch({ type: "toggle", scopeKey, id }),
        expand: (id) => dispatch({ type: "expand", scopeKey, id }),
        collapse: () => dispatch({ type: "collapse", scopeKey }),
        unpin: (id) => dispatch({ type: "unpin", scopeKey, id }),
      }}
    >
      {children}
    </PinnedOpenUiWebContext>
  );
}

export function usePinnedOpenUiWeb(): PinnedOpenUiWebActions | null {
  return useContext(PinnedOpenUiWebContext);
}

function PinnedDockCardBody({ item }: { readonly item: PinnedOpenUiWebItem }) {
  if (item.kind === "z0-swarm") {
    const snapshot = parseSwarmTopologySnapshot(item.code);
    if (snapshot) {
      return <RippleSwarmTopologyCard snapshot={snapshot} />;
    }
  }
  const Renderer = item.kind === "openui-v2" ? OpenUiChartsLazy : OpenUiReportLazy;
  return (
    <RenderErrorBoundary
      resetKeys={[item.id, item.code]}
      fallback={
        <p role="alert" className="p-3 text-xs text-destructive-foreground">
          Pinned card unavailable.
        </p>
      }
    >
      <Suspense
        fallback={
          <p role="status" className="p-3 text-xs text-muted-foreground">
            Loading pinned card...
          </p>
        }
      >
        <Renderer code={item.code} isStreaming={false} />
      </Suspense>
    </RenderErrorBoundary>
  );
}

export function PinnedOpenUiWebDock() {
  const pinning = usePinnedOpenUiWeb();
  if (!pinning || pinning.scopeState.items.length === 0) {
    return null;
  }

  const { items, expandedId } = pinning.scopeState;
  const expanded = items.find((item) => item.id === expandedId) ?? null;

  return (
    <section
      aria-label="Pinned cards above composer"
      data-testid="z0-pinned-openui-dock"
      className="mb-2 rounded-lg border border-border bg-card p-2 text-card-foreground shadow-sm"
    >
      {expanded ? (
        <div
          data-testid="z0-pinned-openui-expanded"
          className="mb-2 max-h-96 overflow-y-auto rounded-md border border-border bg-background p-2"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-border pb-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              Pinned · {expanded.label}
            </span>
            <button
              type="button"
              aria-label={`Collapse ${expanded.label}`}
              onClick={pinning.collapse}
              className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
            >
              Collapse
            </button>
          </div>
          <PinnedDockCardBody key={expanded.id} item={expanded} />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {items.map((item) => {
          const isExpanded = expanded?.id === item.id;
          return (
            <div key={item.id} className="inline-flex max-w-full flex-wrap items-center gap-1">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={`Pinned ${item.label}`}
                onClick={() => pinning.toggle(item.id)}
                className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="truncate">{item.label}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {isExpanded ? "Collapse" : "Expand"}
                </span>
              </button>
              <button
                type="button"
                aria-label={`Unpin ${item.label}`}
                onClick={() => pinning.unpin(item.id)}
                className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                Unpin
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
