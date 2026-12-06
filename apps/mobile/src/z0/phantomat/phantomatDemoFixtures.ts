/* oxlint-disable t3code/no-untranslated-copy -- fixture payloads are agent-authored envelopes, not app copy. */
import { RuntimeRequestId, type ScopedThreadRef } from "@t3tools/contracts";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";

const entry = (
  id: string,
  title: string,
  requestKind: ChildThreadApproval["approval"]["requestKind"],
  reason: string,
): ChildThreadApproval => ({
  thread: { environmentId: "demo-env", threadId: `demo-${id}` } as unknown as ScopedThreadRef,
  title,
  approval: {
    requestId: RuntimeRequestId.make(`demo-${id}`),
    requestKind,
    createdAt: "2026-12-06T00:00:00Z",
    responseCapability: "live",
    reason,
  },
});

/** Two plain file reads (bulk-approvable) and one command (the hero), so the dock has a real ranking to show. */
export const PHANTOMAT_DEMO_APPROVALS: ReadonlyArray<ChildThreadApproval> = [
  entry("run", "Deploy staging", "command", "Run pnpm deploy --env staging"),
  entry("cfg", "Read config", "file-read", "Read ~/.config/app.json"),
  entry("log", "Read logs", "file-read", "Read ./logs/build.log"),
];

const CARD = {
  schema: "taku.feed-card/1",
  createdAt: "2026-12-06T00:00:00Z",
  id: "demo-metric",
  kind: "metric",
  title: "Approvals cleared",
  body: { value: "0", unit: "pending", tone: "good" },
};

/** An assistant message as a thread would hold it: prose, one `z0_card` fence, prose. */
export const PHANTOMAT_DEMO_ASSISTANT_MARKDOWN = [
  "Three approvals are waiting. Here is the board.",
  "",
  "```z0_card",
  JSON.stringify(CARD),
  "```",
  "",
  "Drag the orb onto a card, or circle one with the pen.",
].join("\n");
