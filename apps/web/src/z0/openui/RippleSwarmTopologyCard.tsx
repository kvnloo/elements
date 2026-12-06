/* oxlint-disable t3code/no-untranslated-copy -- fork-owned Ripple AODL live swarm topology card (Dash #776 parity); English-only until graduation. */
import { useState } from "react";
import { z } from "zod/v4";

export type SwarmLaneState = "settled" | "live" | "needs_you" | "failed";
export type SwarmFeedbackKind = "accept" | "not_now" | "wrong_action" | "already_done";

export interface SwarmLaneNode {
  readonly id: string;
  readonly label: string;
  readonly role: string;
  readonly state: SwarmLaneState;
  readonly summary: string;
  readonly evidence: string;
  readonly updatedAgoLabel: string;
  readonly parentId?: string | undefined;
  readonly actionLabel?: string | undefined;
}

export interface SwarmTopologySnapshot {
  readonly schema: "z0.swarm.topology.v1";
  readonly contractId: string;
  readonly revision: number;
  readonly headline: string;
  readonly evidenceFreshness: string;
  readonly nodes: ReadonlyArray<SwarmLaneNode>;
}

const swarmNodeSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  role: z.string().min(1).max(80),
  state: z.enum(["settled", "live", "needs_you", "failed"]),
  summary: z.string().min(1).max(400),
  evidence: z.string().max(400),
  updatedAgoLabel: z.string().min(1).max(60),
  parentId: z.string().min(1).max(80).optional(),
  actionLabel: z.string().min(1).max(80).optional(),
});

const swarmTopologySchema = z.object({
  schema: z.literal("z0.swarm.topology.v1"),
  contractId: z.string().min(1).max(120),
  revision: z.number().int().min(0),
  headline: z.string().min(1).max(200),
  evidenceFreshness: z.string().min(1).max(80),
  nodes: z.array(swarmNodeSchema).min(1).max(32),
});

export function parseSwarmTopologySnapshot(raw: string): SwarmTopologySnapshot | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = swarmTopologySchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

interface StateMeta {
  readonly badgeText: string;
  readonly badgeClassName: string;
}

function getStateMeta(state: SwarmLaneState): StateMeta {
  switch (state) {
    case "settled":
      return {
        badgeText: "Settled",
        badgeClassName:
          "shrink-0 rounded border border-border bg-card px-2 py-0.5 text-xs font-semibold text-foreground",
      };
    case "live":
      return {
        badgeText: "Live",
        badgeClassName:
          "shrink-0 rounded border border-info bg-card px-2 py-0.5 text-xs font-semibold text-info-foreground",
      };
    case "needs_you":
      return {
        badgeText: "Needs you",
        badgeClassName:
          "shrink-0 rounded border border-warning bg-card px-2 py-0.5 text-xs font-semibold text-warning-foreground",
      };
    case "failed":
      return {
        badgeText: "Failed",
        badgeClassName:
          "shrink-0 rounded border border-destructive bg-card px-2 py-0.5 text-xs font-semibold text-destructive-foreground",
      };
  }
}

export function RippleSwarmTopologyCard({
  snapshot,
  onDecision,
}: {
  readonly snapshot: SwarmTopologySnapshot;
  readonly onDecision?: (nodeId: string, feedback: SwarmFeedbackKind) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    snapshot.nodes.find((node) => node.state === "needs_you" || node.state === "failed")?.id ??
      snapshot.nodes[0]?.id ??
      null,
  );
  const [decisionsByNode, setDecisionsByNode] = useState<
    Readonly<Record<string, SwarmFeedbackKind>>
  >({});

  const counts = snapshot.nodes.reduce(
    (acc, node) => {
      acc[node.state] += 1;
      return acc;
    },
    { settled: 0, live: 0, needs_you: 0, failed: 0 },
  );

  const selectedNode = snapshot.nodes.find((node) => node.id === selectedId) ?? null;

  const recordDecision = (nodeId: string, feedback: SwarmFeedbackKind) => {
    setDecisionsByNode((prev) => ({ ...prev, [nodeId]: feedback }));
    onDecision?.(nodeId, feedback);
  };

  return (
    <section
      aria-label={`Swarm topology ${snapshot.headline}`}
      data-testid="z0-ripple-swarm-topology"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-3 text-card-foreground"
    >
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-2">
        <div className="min-w-0 space-y-0.5">
          <p className="font-mono text-xs font-semibold tracking-wide text-foreground uppercase">
            Ripple · AODL Swarm
          </p>
          <h3 className="text-sm font-semibold text-foreground">{snapshot.headline}</h3>
          <p className="text-xs text-muted-foreground">
            {snapshot.contractId} · rev {snapshot.revision} · Evidence {snapshot.evidenceFreshness}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Swarm state counts">
          <span className="rounded border border-info bg-card px-2 py-0.5 text-xs font-medium text-info-foreground">
            Live {counts.live}
          </span>
          <span className="rounded border border-warning bg-card px-2 py-0.5 text-xs font-medium text-warning-foreground">
            Needs you {counts.needs_you}
          </span>
          <span className="rounded border border-destructive bg-card px-2 py-0.5 text-xs font-medium text-destructive-foreground">
            Failed {counts.failed}
          </span>
          <span className="rounded border border-border bg-card px-2 py-0.5 text-xs font-medium text-foreground">
            Settled {counts.settled}
          </span>
        </div>
      </header>

      <div className="flex flex-col gap-2" role="list" aria-label="Swarm lanes">
        {snapshot.nodes.map((node) => {
          const isSelected = selectedNode?.id === node.id;
          const meta = getStateMeta(node.state);
          const recordedDecision = decisionsByNode[node.id];
          const parentNode = node.parentId
            ? snapshot.nodes.find((candidate) => candidate.id === node.parentId)
            : undefined;

          return (
            <div
              key={node.id}
              role="listitem"
              className="rounded-md border border-border bg-background p-2.5 text-foreground"
            >
              {parentNode ? (
                <p className="mb-1 font-mono text-xs text-muted-foreground">
                  After {parentNode.label} ({parentNode.role})
                </p>
              ) : null}

              <button
                type="button"
                aria-expanded={isSelected}
                aria-label={`Inspect lane ${node.label}`}
                onClick={() => setSelectedId(isSelected ? null : node.id)}
                className="flex min-h-11 w-full items-center justify-between gap-2 rounded text-left focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-foreground">
                    {node.label}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {node.role} · {node.updatedAgoLabel}
                  </span>
                </span>
                <span className={meta.badgeClassName}>{meta.badgeText}</span>
              </button>

              {isSelected ? (
                <div
                  className="mt-2 space-y-2 border-t border-border pt-2 text-xs text-foreground"
                  data-testid={`z0-swarm-lane-detail-${node.id}`}
                >
                  <p className="text-foreground">{node.summary}</p>
                  <p className="font-mono text-xs text-muted-foreground">
                    Evidence: {node.evidence || "No artifact attached yet"}
                  </p>
                  {recordedDecision ? (
                    <p role="status" className="font-mono text-xs font-medium text-info-foreground">
                      Recorded response: {recordedDecision}
                    </p>
                  ) : null}
                  {onDecision || node.state === "needs_you" ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => recordDecision(node.id, "accept")}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-primary bg-primary px-3 text-xs font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {node.actionLabel ?? "Accept action"}
                      </button>
                      <button
                        type="button"
                        onClick={() => recordDecision(node.id, "not_now")}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        Not now
                      </button>
                      <button
                        type="button"
                        onClick={() => recordDecision(node.id, "already_done")}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        Already done
                      </button>
                      <button
                        type="button"
                        onClick={() => recordDecision(node.id, "wrong_action")}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        Wrong action
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
