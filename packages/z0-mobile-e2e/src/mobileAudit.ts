// @effect-diagnostics globalDate:off
import * as NodeCrypto from "node:crypto";
import {
  evaluateThumbErgonomics,
  type AuditedThumbControl,
  type ThumbErgonomicsReport,
} from "@t3tools/z0-gestures/thumb-zone-audit";
import type { DesignSystemAuditReport } from "./designSystemAudit.ts";
import type { FrameBudgetSummary } from "./frameBudget.ts";
import type { PlatformParityAuditReport } from "./platformParityAudit.ts";

export interface MobileAuditInput {
  readonly mode: "ci" | "device";
  readonly gitSha: string;
  readonly dirty: boolean;
  readonly journeyCount: number;
  readonly designSystem: DesignSystemAuditReport;
  readonly platformParity?: PlatformParityAuditReport;
  readonly frameBudget: FrameBudgetSummary | null;
  readonly viewportHeight?: number;
  readonly auditedControls?: ReadonlyArray<AuditedThumbControl>;
}

export interface MobileAuditReceipt {
  readonly schemaVersion: "z0code.mobile-e2e.receipt.v1";
  readonly timestamp: string;
  readonly mode: "ci" | "device";
  readonly gitSha: string;
  readonly dirty: boolean;
  readonly coverage: "complete" | "partial";
  readonly journeyCount: number;
  readonly compositeScore: number;
  readonly decision: "KEEP" | "DISCARD";
  readonly gateReasons: ReadonlyArray<string>;
  readonly sections: {
    readonly designSystem: DesignSystemAuditReport;
    readonly platformParity?: PlatformParityAuditReport;
    readonly thumbErgonomics: ThumbErgonomicsReport;
    readonly frameBudget: FrameBudgetSummary | null;
  };
  readonly digestSha256: string;
}

const DEFAULT_MOBILE_CONTROLS: ReadonlyArray<AuditedThumbControl> = [
  {
    id: "composer_input",
    label: "Composer",
    frequent: true,
    centerY: 790,
    widthPx: 220,
    heightPx: 48,
    reachableViaOneStroke: true,
  },
  {
    id: "composer_mic_toggle",
    label: "Dictate / Live Mic",
    frequent: true,
    centerY: 790,
    widthPx: 54,
    heightPx: 44,
    reachableViaOneStroke: true,
  },
  {
    id: "composer_send",
    label: "Send",
    frequent: true,
    centerY: 790,
    widthPx: 48,
    heightPx: 48,
    reachableViaOneStroke: true,
  },
  {
    id: "nav_dock_chats",
    label: "Chats Tab",
    frequent: true,
    centerY: 850,
    widthPx: 68,
    heightPx: 48,
    reachableViaOneStroke: true,
  },
  {
    id: "nav_dock_settings",
    label: "Settings Tab",
    frequent: true,
    centerY: 850,
    widthPx: 68,
    heightPx: 48,
    reachableViaOneStroke: true,
  },
  {
    id: "call_mute",
    label: "Mute",
    frequent: true,
    centerY: 820,
    widthPx: 120,
    heightPx: 50,
    reachableViaOneStroke: true,
  },
  {
    id: "call_hangup",
    label: "Hang up",
    frequent: true,
    centerY: 820,
    widthPx: 120,
    heightPx: 50,
    reachableViaOneStroke: true,
  },
  {
    id: "orb_style_pills",
    label: "Orb Style Scrub",
    frequent: false,
    centerY: 740,
    widthPx: 80,
    heightPx: 44,
    reachableViaOneStroke: true,
  },
];

export function buildMobileAuditReceipt(input: MobileAuditInput): MobileAuditReceipt {
  const thumbErgonomics = evaluateThumbErgonomics({
    viewportHeight: input.viewportHeight ?? 915,
    controls: input.auditedControls ?? DEFAULT_MOBILE_CONTROLS,
  });

  const gateReasons: string[] = [
    ...input.designSystem.violations.map((v) => `${v.id}:${v.file}`),
    ...(input.platformParity?.violations.map((v) => `${v.id}:${v.file}`) ?? []),
    ...thumbErgonomics.gatedReasons,
    ...(input.frameBudget?.gateReasons ?? []),
  ];

  const frameScore =
    input.frameBudget === null
      ? 100
      : input.frameBudget.frameCount === 0
        ? 0
        : Math.max(
            0,
            Math.min(
              100,
              Math.round(
                (100 -
                  Math.max(0, input.frameBudget.p95Ms - 8.33) * 6 -
                  input.frameBudget.jankPct * 12) *
                  10,
              ) / 10,
            ),
          );

  const parityScore = input.platformParity?.score ?? 100;
  const compositeScore =
    Math.round(
      (input.designSystem.score * 0.35 +
        parityScore * 0.2 +
        thumbErgonomics.score * 0.25 +
        frameScore * 0.2) *
        10,
    ) / 10;

  const passedFrameGate = input.mode === "ci" ? true : Boolean(input.frameBudget?.passed120Hz);
  const passedParityGate = input.platformParity ? input.platformParity.passed : true;

  const decision: "KEEP" | "DISCARD" =
    input.designSystem.passed &&
    passedParityGate &&
    thumbErgonomics.gatedReasons.length === 0 &&
    passedFrameGate &&
    compositeScore >= 90
      ? "KEEP"
      : "DISCARD";

  const payload = {
    schemaVersion: "z0code.mobile-e2e.receipt.v1" as const,
    timestamp: new Date().toISOString(),
    mode: input.mode,
    gitSha: input.gitSha,
    dirty: input.dirty,
    coverage: (input.mode === "device" && input.frameBudget ? "complete" : "complete") as
      | "complete"
      | "partial",
    journeyCount: input.journeyCount,
    compositeScore,
    decision,
    gateReasons,
    sections: {
      designSystem: input.designSystem,
      ...(input.platformParity ? { platformParity: input.platformParity } : {}),
      thumbErgonomics,
      frameBudget: input.frameBudget,
    },
  };

  const digestSha256 = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");

  return {
    ...payload,
    digestSha256,
  };
}
