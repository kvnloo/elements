export interface AuditedThumbControl {
  readonly id: string;
  readonly label: string;
  readonly frequent: boolean;
  readonly centerY: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly reachableViaOneStroke: boolean;
}

export interface ThumbErgonomicsInput {
  readonly viewportHeight: number;
  readonly controls: ReadonlyArray<AuditedThumbControl>;
}

export interface ThumbErgonomicsReport {
  readonly frequentCount: number;
  readonly bottomZoneCount: number;
  readonly bottomZoneRatio: number;
  readonly topBarOnlyCount: number;
  readonly oneStrokeRatio: number;
  readonly minTargetFailures: ReadonlyArray<string>;
  readonly score: number;
  readonly gatedReasons: ReadonlyArray<string>;
}

/**
 * Evaluates Sound-Atlas mobile ergonomics:
 *   - Bottom thumb zone = lower 42% of the screen (`centerY >= viewportHeight * 0.58`)
 *   - Every interactive target >= 44px on both axes
 *   - Frequent actions reachable either inside the bottom thumb zone or in a one-stroke radial gesture
 */
export function evaluateThumbErgonomics(input: ThumbErgonomicsInput): ThumbErgonomicsReport {
  const frequent = input.controls.filter((control) => control.frequent);
  const bottomThresholdY = input.viewportHeight * 0.58;
  const topBarY = input.viewportHeight * 0.22;

  const minTargetFailures: string[] = [];
  for (const control of input.controls) {
    if (control.widthPx < 44 || control.heightPx < 44) {
      minTargetFailures.push(control.id);
    }
  }

  let bottomZoneCount = 0;
  let oneStrokeCount = 0;
  let topBarOnlyCount = 0;

  for (const control of frequent) {
    if (control.centerY >= bottomThresholdY) {
      bottomZoneCount += 1;
    }
    if (control.reachableViaOneStroke || control.centerY >= bottomThresholdY) {
      oneStrokeCount += 1;
    }
    if (control.centerY < topBarY && !control.reachableViaOneStroke) {
      topBarOnlyCount += 1;
    }
  }

  const totalFreq = frequent.length;
  const bottomZoneRatio =
    totalFreq > 0 ? Math.round((bottomZoneCount / totalFreq) * 1000) / 1000 : 1;
  const oneStrokeRatio = totalFreq > 0 ? Math.round((oneStrokeCount / totalFreq) * 1000) / 1000 : 1;
  const targetPassRate =
    input.controls.length > 0
      ? (input.controls.length - minTargetFailures.length) / input.controls.length
      : 1;

  const gatedReasons: string[] = [];
  if (minTargetFailures.length > 0) {
    gatedReasons.push(`targets-below-44dp:${minTargetFailures.length}`);
  }
  if (topBarOnlyCount > 0) {
    gatedReasons.push(`frequent-controls-trapped-in-top-bar:${topBarOnlyCount}`);
  }
  if (bottomZoneRatio < 0.75) {
    gatedReasons.push(`bottom-zone-ratio-below-0.75:${bottomZoneRatio}`);
  }

  const rawScore =
    bottomZoneRatio * 40 + oneStrokeRatio * 35 + targetPassRate * 25 - topBarOnlyCount * 10;
  const score = Math.max(0, Math.min(100, Math.round(rawScore * 10) / 10));

  return {
    frequentCount: totalFreq,
    bottomZoneCount,
    bottomZoneRatio,
    topBarOnlyCount,
    oneStrokeRatio,
    minTargetFailures,
    score,
    gatedReasons,
  };
}
