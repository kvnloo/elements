/* oxlint-disable t3code/no-untranslated-copy -- fork-owned, flag-gated dogfood surface; English-only until it graduates. */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ApprovalResponder } from "@t3tools/client-runtime/state/thread-requests";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";

import { authenticate, canAuthenticate } from "../../../modules/z0-system-surfaces";
import {
  approveWithBiometric,
  castAvailable,
  castReceipt,
  castToRipple,
  resolveApprovalGate,
  subscribeCastHandler,
  swipeApproveReceipt,
  type SwipeApproval,
} from "./attentionActions";
import { attentionCardVisible, deriveAttention } from "./attentionModel";
import { useZ0ThreadSurfaceSync } from "../ripple/surfaceSyncBridge";
import { Z0AttentionCard } from "./Z0AttentionCard";

const DEVICE_LOCK_GATE = { canAuthenticate, authenticate };

/** Thread-detail host for the attention card; renders nothing when there is nothing to decide. */
export function Z0ThreadAttention(props: {
  readonly thread: EnvironmentThreadShell;
  readonly approvals: ReadonlyArray<SwipeApproval>;
  readonly canOperate: boolean;
  readonly onRespond: ApprovalResponder;
}) {
  const castReady = useSyncExternalStore(subscribeCastHandler, castAvailable, castAvailable);
  const summary = deriveAttention(props.thread, props.approvals.length);
  const first = props.approvals[0] ?? null;
  const pr = summary.pullRequest;
  useZ0ThreadSurfaceSync({
    thread_id: String(props.thread.id),
    ...(pr ? { pr_url: pr.url, repo: pr.repository } : {}),
    ...(props.thread.title ? { title: props.thread.title } : {}),
  });
  if (!attentionCardVisible(summary)) return null;

  return (
    <Z0AttentionCard
      summary={summary}
      canApprove={props.canOperate && first?.responseCapability === "live"}
      canCast={castReady}
      onApprove={async () =>
        swipeApproveReceipt(
          await approveWithBiometric({
            approval: first,
            gate: resolveApprovalGate(DEVICE_LOCK_GATE),
            title: `Approve: ${props.thread.title || "agent request"}`,
            respond: async (requestId, decision) => {
              const result = await props.onRespond(requestId, decision);
              return result !== undefined && AsyncResult.isSuccess(result);
            },
          }),
        )
      }
      onCast={async () =>
        castReceipt(
          await castToRipple({
            surface: "ripple",
            environment_id: String(props.thread.environmentId),
            thread_id: String(props.thread.id),
            ...(pr ? { pr_url: pr.url, repo: pr.repository } : {}),
          }),
        )
      }
    />
  );
}
