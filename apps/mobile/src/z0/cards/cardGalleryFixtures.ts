/* oxlint-disable t3code/no-untranslated-copy -- fixture payloads are agent-authored envelopes, not app copy. */
const base = { schema: "taku.feed-card/1", createdAt: "2026-12-05T00:00:00Z" } as const;
// 1x1 PNG; the image card stretches it, so the card shows a flat swatch without network access.
const SWATCH =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** One raw envelope per native kind: the same JSON an agent would emit, routed through `routeCard`. */
export const Z0_GALLERY_CARDS: ReadonlyArray<{ readonly id: string } & Record<string, unknown>> = [
  {
    ...base,
    id: "g-metric",
    kind: "metric",
    title: "CI pass rate",
    body: { value: "98.4", unit: "%", delta: "+1.2", tone: "good" },
  },
  {
    ...base,
    id: "g-list",
    kind: "list",
    title: "Open lanes",
    body: {
      rows: [
        { id: "1", label: "elements W1.2c", detail: "device proof running", tone: "good" },
        { id: "2", label: "ripple spatial desk", detail: "awaiting review", tone: "warn" },
        { id: "3", label: "foojay resolve", detail: "transient failure", tone: "bad" },
      ],
    },
  },
  {
    ...base,
    id: "g-chart",
    kind: "chart",
    title: "Tokens per hour",
    body: {
      style: "bar",
      points: [4, 9, 6, 12, 8, 15],
      labels: ["a", "b", "c", "d", "e", "f"],
      unit: "k",
    },
  },
  {
    ...base,
    id: "g-approval",
    kind: "approval",
    title: "Read config",
    body: {
      question: "Allow reading ~/.config/app.json?",
      requestId: "gallery-r1",
      risk: "low",
      detail: "file-read",
    },
  },
  {
    ...base,
    id: "g-app",
    kind: "app",
    title: "Staging deploy",
    app: "ci",
    body: { appId: "ci", state: "green", summary: "verify-0 and verify-1 passed" },
  },
  {
    ...base,
    id: "g-needs-you",
    kind: "needs-you",
    title: "Blocked on you",
    body: { reason: "Needs a sudo password to continue", action: "answer" },
  },
  {
    ...base,
    id: "g-receipt",
    kind: "receipt",
    title: "Merged",
    body: { verb: "merged", summary: "PR #111 to staging", refs: ["#111"], verified: true },
  },
  {
    ...base,
    id: "g-media",
    kind: "media-diff",
    title: "Hero Dock before/after",
    body: { mode: "image", uri: SWATCH },
  },
  {
    ...base,
    id: "g-diff",
    kind: "media-diff",
    title: "Diff stat",
    body: {
      mode: "diff",
      path: "apps/mobile/src/z0/cards/FeedCardView.tsx",
      additions: 12,
      deletions: 3,
    },
  },
];
