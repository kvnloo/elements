import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { setAppearanceMode } from "~/hooks/useTheme";
import { render } from "../../../test/render";
import { MarkdownOpenUiCodeBlock } from "../openui/MarkdownOpenUiCodeBlock";
import { PinnedOpenUiWebDock, PinnedOpenUiWebProvider } from "../openui/PinnedOpenUiWeb";
import {
  RippleSwarmTopologyCard,
  type SwarmFeedbackKind,
  type SwarmTopologySnapshot,
} from "../openui/RippleSwarmTopologyCard";
import {
  auditContrastWcagAA,
  auditHitTargets,
  auditZeroOverlap,
  emitUxMetricsReport,
  runA29AccumulationCheck,
} from "./uxProbes";

const SAMPLE_REPORT_V1 = `root = Report("Nightly Latency", "Voice and UI targets.", [{"label": "TTFW p50", "value": "0.84s"}, {"label": "Frame p99", "value": "7.9ms"}], ["Surface", "Status"], [["Web", "PASS"], ["Mobile", "PASS"]], [{"label": "A1 UX", "value": 92}])`;

const SAMPLE_SWARM: SwarmTopologySnapshot = {
  schema: "z0.swarm.topology.v1",
  contractId: "z0code-goal",
  revision: 4,
  headline: "Full-App UX Completion Swarm",
  evidenceFreshness: "14s ago",
  nodes: [
    {
      id: "w0-glass",
      label: "W0.1 Glass + Pywal Staging",
      role: "poteto · mobile",
      state: "settled",
      summary: "Merged Window Glass + Pywal palette extraction cleanly onto staging.",
      evidence: "commit 1f3433e · S25 VD pass",
      updatedAgoLabel: "4m ago",
    },
    {
      id: "w1-bench",
      label: "Tier-1 Web/Desktop UX Climb",
      role: "neon · web+bench",
      state: "live",
      summary: "Running Chromium hit-target, contrast, and A29 non-accumulation probes.",
      evidence: "packages/z0-ux-climb · 7 active journeys",
      updatedAgoLabel: "14s ago",
      parentId: "w0-glass",
    },
    {
      id: "w1-review",
      label: "Needs-You Visual Sign-off",
      role: "director · look-dev",
      state: "needs_you",
      summary: "Confirm Prism glass refraction step and swarm card typography weights.",
      evidence: "Look-Spec v2 snapshot ready",
      updatedAgoLabel: "2m ago",
      parentId: "w1-bench",
      actionLabel: "Approve look spec",
    },
    {
      id: "w1-legacy",
      label: "Legacy Perfetto Trace",
      role: "intel · device",
      state: "failed",
      summary: "Display 0 guard triggered on earlier cold probe before VD switch.",
      evidence: "vd-safety guard ok",
      updatedAgoLabel: "9m ago",
    },
  ],
};

function UxClimbHarness({
  initialScopeKey = "thread-alpha",
  onDecision,
}: {
  readonly initialScopeKey?: string;
  readonly onDecision?: (nodeId: string, feedback: SwarmFeedbackKind) => void;
}) {
  const [scopeKey, setScopeKey] = useState(initialScopeKey);
  const [draftValue, setDraftValue] = useState("ship it cleanly");

  return (
    <div data-testid="ux-harness-root" className="min-w-0 bg-background p-4 text-foreground">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setScopeKey("thread-alpha")}
          className="inline-flex min-h-11 min-w-11 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground"
        >
          Switch Thread Alpha
        </button>
        <button
          type="button"
          onClick={() => setScopeKey("thread-beta")}
          className="inline-flex min-h-11 min-w-11 items-center rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground"
        >
          Switch Thread Beta
        </button>
      </div>

      <PinnedOpenUiWebProvider scopeKey={scopeKey}>
        <div className="space-y-3">
          <MarkdownOpenUiCodeBlock
            code={SAMPLE_REPORT_V1}
            version={1}
            isStreaming={false}
            label="Nightly Latency"
          />
          <RippleSwarmTopologyCard
            snapshot={SAMPLE_SWARM}
            {...(onDecision ? { onDecision } : {})}
          />
          <PinnedOpenUiWebDock />
          <div className="rounded-lg border border-border bg-card p-3">
            <label htmlFor="ux-composer-draft" className="mb-1 block text-xs font-semibold">
              Composer Draft
            </label>
            <textarea
              id="ux-composer-draft"
              data-testid="ux-composer-input"
              value={draftValue}
              onChange={(event) => setDraftValue(event.target.value)}
              className="min-h-11 w-full rounded border border-border bg-background p-2 text-sm text-foreground"
            />
          </div>
        </div>
      </PinnedOpenUiWebProvider>
    </div>
  );
}

const measuredBenchSummary = {
  totalInteractiveTargets: 0,
  hitTargetsPassing: 0,
  overlapPairs: 0,
  contrastCheckedNodes: 0,
  contrastPassingNodes: 0,
  minContrastRatio: 21,
  tapLatencyP95Ms: 0,
  frameBudgetP99Ms: 0,
  a29DomDeltaAfter20Cycles: 0,
  rootRemounted: false,
};

describe("z0code full-app UX hill-climb bench", () => {
  it("[journey:pinned-ephemeral-dock] pins, expands, collapses, unpins, and isolates pins across threads", async () => {
    await page.viewport(1280, 900);
    await using screen = await render(<UxClimbHarness />);

    await userEvent.click(page.getByRole("button", { name: "Pin Nightly Latency above composer" }));
    await expect.element(screen.getByTestId("z0-pinned-openui-dock")).toBeVisible();
    await expect.element(screen.getByText("Pinned to input bar · Nightly Latency")).toBeVisible();

    const chip = screen.getByRole("button", { name: "Pinned Nightly Latency" });
    await expect.element(chip).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(chip);
    await expect.element(chip).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByTestId("z0-pinned-openui-expanded")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Switch Thread Beta" }));
    await expect.element(screen.getByTestId("z0-pinned-openui-dock")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Switch Thread Alpha" }));
    await expect.element(screen.getByTestId("z0-pinned-openui-dock")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Collapse Nightly Latency" }));
    await expect.element(screen.getByTestId("z0-pinned-openui-expanded")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Unpin Nightly Latency" }).first());
    await expect.element(screen.getByTestId("z0-pinned-openui-dock")).not.toBeInTheDocument();
  });

  it("[journey:ripple-swarm-topology] renders non-color lane badges, evidence, and explicit feedback actions", async () => {
    await page.viewport(1280, 900);
    const recorded: Array<{ nodeId: string; feedback: SwarmFeedbackKind }> = [];
    await using screen = await render(
      <UxClimbHarness onDecision={(nodeId, feedback) => recorded.push({ nodeId, feedback })} />,
    );

    await expect.element(screen.getByTestId("z0-ripple-swarm-topology")).toBeVisible();
    await expect.element(screen.getByText("Full-App UX Completion Swarm")).toBeVisible();
    await expect.element(screen.getByText("Live 1")).toBeVisible();
    await expect.element(screen.getByText("Needs you 1")).toBeVisible();
    await expect.element(screen.getByText("Failed 1")).toBeVisible();
    await expect.element(screen.getByText("Settled 1")).toBeVisible();

    await expect.element(screen.getByText("Approve look spec")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(recorded).toEqual([{ nodeId: "w1-review", feedback: "not_now" }]);
    await expect.element(screen.getByText("Recorded response: not_now")).toBeVisible();

    await userEvent.click(
      screen.getByRole("button", { name: "Inspect lane W0.1 Glass + Pywal Staging" }),
    );
    await expect.element(screen.getByTestId("z0-swarm-lane-detail-w0-glass")).toBeVisible();
  });

  it("[journey:wcag-contrast-dark-light] passes WCAG-AA 4.5:1 text contrast in both light and dark modes", async () => {
    setAppearanceMode("light");
    try {
      await page.viewport(1280, 900);
      await using screen = await render(
        <div className="w-[720px] bg-background">
          <UxClimbHarness />
        </div>,
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Pin Nightly Latency above composer" }),
      );
      const lightAudit = auditContrastWcagAA(screen.container, 4.5, false);
      expect(lightAudit.checked).toBeGreaterThan(10);
      expect(lightAudit.failures, JSON.stringify(lightAudit.failures)).toHaveLength(0);

      setAppearanceMode("dark");
      await screen.rerender(
        <div className="dark w-[720px] bg-background">
          <UxClimbHarness />
        </div>,
      );
      const darkAudit = auditContrastWcagAA(screen.container, 4.5, true);
      expect(darkAudit.checked).toBeGreaterThan(10);
      expect(darkAudit.failures, JSON.stringify(darkAudit.failures)).toHaveLength(0);

      measuredBenchSummary.contrastCheckedNodes = lightAudit.checked + darkAudit.checked;
      measuredBenchSummary.contrastPassingNodes = lightAudit.passing + darkAudit.passing;
      measuredBenchSummary.minContrastRatio = Math.min(lightAudit.minRatio, darkAudit.minRatio);
    } finally {
      setAppearanceMode("light");
    }
  });

  it("[journey:hit-targets-zero-overlap] enforces >= 44px touch targets and zero overlap at desktop and phone widths", async () => {
    await page.viewport(1280, 900);
    await using desktopScreen = await render(
      <div className="w-[960px] bg-background">
        <UxClimbHarness />
      </div>,
    );
    await userEvent.click(
      desktopScreen.getByRole("button", { name: "Pin Nightly Latency above composer" }),
    );
    await userEvent.click(desktopScreen.getByRole("button", { name: "Pinned Nightly Latency" }));
    const desktopHits = auditHitTargets(desktopScreen.container, 44);
    const desktopOverlaps = auditZeroOverlap(desktopScreen.container);
    expect(desktopHits.failures, JSON.stringify(desktopHits.failures)).toHaveLength(0);
    expect(desktopOverlaps, JSON.stringify(desktopOverlaps)).toHaveLength(0);

    await page.viewport(390, 844);
    await using phoneScreen = await render(
      <div className="w-[370px] bg-background">
        <UxClimbHarness />
      </div>,
    );
    await userEvent.click(
      phoneScreen.getByRole("button", { name: "Pin Nightly Latency above composer" }),
    );
    const phoneHits = auditHitTargets(phoneScreen.container, 44);
    const phoneOverlaps = auditZeroOverlap(phoneScreen.container);
    expect(phoneHits.failures, JSON.stringify(phoneHits.failures)).toHaveLength(0);
    expect(phoneOverlaps, JSON.stringify(phoneOverlaps)).toHaveLength(0);

    measuredBenchSummary.totalInteractiveTargets = desktopHits.total + phoneHits.total;
    measuredBenchSummary.hitTargetsPassing = desktopHits.passing + phoneHits.passing;
    measuredBenchSummary.overlapPairs = desktopOverlaps.length + phoneOverlaps.length;
  });

  it("[journey:a29-non-accumulation] keeps DOM nodes and interaction latency bounded across 20 pin/inspect cycles", async () => {
    await page.viewport(1280, 900);
    await using screen = await render(<UxClimbHarness />);
    await userEvent.click(
      screen.getByRole("button", { name: "Pin Nightly Latency above composer" }),
    );

    const chip = screen.getByRole("button", { name: "Pinned Nightly Latency" });
    const a29 = await runA29AccumulationCheck(
      screen.container,
      async () => {
        await userEvent.click(chip);
      },
      undefined,
      20,
    );

    expect(a29.domDelta).toBeLessThanOrEqual(5);
    expect(a29.latencyP95Ms).toBeLessThan(300);

    measuredBenchSummary.a29DomDeltaAfter20Cycles = a29.domDelta;
    measuredBenchSummary.tapLatencyP95Ms = a29.latencyP95Ms;
    measuredBenchSummary.frameBudgetP99Ms = a29.frameBudgetP99Ms;
  });

  it("[journey:root-pin-mount-stability] preserves composer DOM node identity and draft text when dock expands or switches thread", async () => {
    await page.viewport(1280, 900);
    await using screen = await render(<UxClimbHarness />);
    const textareaBefore = screen.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="ux-composer-input"]',
    )!;
    expect(textareaBefore).not.toBeNull();
    expect(textareaBefore.value).toBe("ship it cleanly");

    await userEvent.click(
      screen.getByRole("button", { name: "Pin Nightly Latency above composer" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Pinned Nightly Latency" }));
    await expect.element(screen.getByTestId("z0-pinned-openui-expanded")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Switch Thread Beta" }));
    await userEvent.click(screen.getByRole("button", { name: "Switch Thread Alpha" }));

    const textareaAfter = screen.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="ux-composer-input"]',
    )!;
    const sameNode = textareaAfter === textareaBefore;
    expect(sameNode).toBe(true);
    expect(textareaAfter.value).toBe("ship it cleanly");
    measuredBenchSummary.rootRemounted = !sameNode;

    await vi.waitFor(() => {
      expect(screen.getByTestId("z0-pinned-openui-dock")).toBeDefined();
    });
    emitUxMetricsReport(measuredBenchSummary);
  });
});
