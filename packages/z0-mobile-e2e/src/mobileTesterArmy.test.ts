// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { runDesignSystemAudit } from "./designSystemAudit.js";
import { evaluateFrameBudget, parseGfxInfoFrameStats } from "./frameBudget.js";
import { buildMobileAuditReceipt } from "./mobileAudit.js";
import { runPlatformParityAudit } from "./platformParityAudit.js";

const REPO_ROOT = NodePath.resolve(__dirname, "..", "..", "..");

const SMOOTH_FRAMESTATS = `
---PROFILEDATA---
Flags,IntendedVsync,Vsync,OldestInputEvent,NewestInputEvent,HandleInputStart,AnimationStart,PerformTraversalsStart,DrawStart,SyncQueued,SyncStart,IssueDrawCommandsStart,SwapBuffers,FrameCompleted,DequeueBufferDuration,QueueBufferDuration,GpuCompleted,
0,1000000000,1000000000,0,0,1000100000,1000200000,1000300000,1001000000,1002000000,1002500000,1003000000,1004500000,1005100000,100000,100000,1006000000,
0,1008333333,1008333333,0,0,1008400000,1008500000,1008600000,1009200000,1010200000,1010500000,1011000000,1012800000,1014200000,100000,100000,1015000000,
0,1016666666,1016666666,0,0,1016700000,1016800000,1016900000,1017500000,1018500000,1018800000,1019300000,1021000000,1023400000,100000,100000,1024000000,
---PROFILEDATA---
`;

const JANKY_FRAMESTATS = `
---PROFILEDATA---
Flags,IntendedVsync,Vsync,OldestInputEvent,NewestInputEvent,HandleInputStart,AnimationStart,PerformTraversalsStart,DrawStart,SyncQueued,SyncStart,IssueDrawCommandsStart,SwapBuffers,FrameCompleted,
0,1000000000,1000000000,0,0,1000100000,1000200000,1000300000,1005000000,1015000000,1016000000,1020000000,1024000000,1028500000,
---PROFILEDATA---
`;

describe("z0-mobile-e2e tester army", () => {
  it("parses Android dumpsys gfxinfo framestats and enforces 120Hz frame budget", () => {
    const smoothDurations = parseGfxInfoFrameStats(SMOOTH_FRAMESTATS);
    expect(smoothDurations).toHaveLength(3);
    const smoothSummary = evaluateFrameBudget(smoothDurations);
    expect(smoothSummary.passed120Hz).toBe(true);
    expect(smoothSummary.p95Ms).toBeLessThanOrEqual(8.33);
    expect(smoothSummary.jankPct).toBe(0);

    const jankyDurations = parseGfxInfoFrameStats(JANKY_FRAMESTATS);
    const jankySummary = evaluateFrameBudget(jankyDurations);
    expect(jankySummary.passed120Hz).toBe(false);
    expect(jankySummary.passed60Hz).toBe(false);
    expect(jankySummary.gateReasons.length).toBeGreaterThan(0);
  });

  it("audits the live repo design system tokens, glass shaders, transitions, and voice cohesion cleanly", () => {
    const report = runDesignSystemAudit(REPO_ROOT);
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
    expect(report.score).toBeGreaterThanOrEqual(95);
  });

  it("audits iOS <-> Android feature parity across all 11 z0code features cleanly", () => {
    const parity = runPlatformParityAudit(REPO_ROOT);
    expect(parity.violations).toEqual([]);
    expect(parity.passed).toBe(true);
    expect(parity.score).toBe(100);
    expect(parity.featureCount).toBe(11);
  });

  it("covers all 10 mobile user journeys in mobile-journeys.json and builds valid O15 receipt", () => {
    const journeys = JSON.parse(
      NodeFS.readFileSync(
        NodePath.join(REPO_ROOT, "packages/z0-mobile-e2e/mobile-journeys.json"),
        "utf8",
      ),
    );
    expect(journeys.journeys).toHaveLength(10);

    const report = runDesignSystemAudit(REPO_ROOT);
    const platformParity = runPlatformParityAudit(REPO_ROOT);
    const receipt = buildMobileAuditReceipt({
      mode: "ci",
      gitSha: "deadbeef",
      dirty: false,
      journeyCount: journeys.journeys.length,
      designSystem: report,
      platformParity,
      frameBudget: evaluateFrameBudget(parseGfxInfoFrameStats(SMOOTH_FRAMESTATS)),
    });
    expect(receipt.decision).toBe("KEEP");
    expect(receipt.compositeScore).toBeGreaterThanOrEqual(95);
    expect(receipt.digestSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("runs mobile-tester-army.mjs --mode ci cleanly end-to-end", () => {
    const out = NodeChildProcess.execFileSync(
      "node",
      [
        NodePath.join(REPO_ROOT, "packages/z0-mobile-e2e/bin/mobile-tester-army.mjs"),
        "--mode",
        "ci",
      ],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    expect(parsed.schemaVersion).toBe("z0code.mobile-e2e.receipt.v1");
    expect(parsed.decision).toBe("KEEP");
    expect(parsed.sections.designSystem.violations).toEqual([]);
    expect(parsed.sections.platformParity.passed).toBe(true);
    expect(parsed.sections.platformParity.violations).toEqual([]);
  });
});
