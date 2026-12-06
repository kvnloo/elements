export interface FrameBudgetSummary {
  readonly frameCount: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly worstMs: number;
  readonly jankFrames: number;
  readonly jankPct: number;
  readonly missed120HzFrames: number;
  readonly missed120HzPct: number;
  readonly passed120Hz: boolean;
  readonly passed60Hz: boolean;
  readonly gateReasons: ReadonlyArray<string>;
}

const FRAME_MS_120HZ = 8.33;
const FRAME_MS_60HZ = 16.67;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(sorted: ReadonlyArray<number>, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round2(sorted[idx] ?? 0);
}

/**
 * Parses `adb shell dumpsys gfxinfo <pkg> framestats` CSV output into per-frame durations (ms).
 * Android framestats rows look like: `FLAGS,INTENDED_VSYNC,VSYNC,...,FRAME_COMPLETED,`
 * Total frame time = `(FRAME_COMPLETED - INTENDED_VSYNC) / 1e6`.
 */
export function parseGfxInfoFrameStats(rawOutput: string): number[] {
  const lines = rawOutput.split(/\r?\n/);
  let inProfile = false;
  let headerColumns: string[] | null = null;
  let intendedIdx = 1;
  let completedIdx = 13;
  const durations: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === "---PROFILEDATA---") {
      inProfile = !inProfile;
      headerColumns = null;
      continue;
    }
    if (!inProfile) continue;

    const parts = line
      .split(",")
      .filter((cell, idx, arr) => !(idx === arr.length - 1 && cell === ""));
    if (!headerColumns && line.startsWith("Flags,")) {
      headerColumns = parts;
      const foundIntended = parts.indexOf("IntendedVsync");
      const foundCompleted = parts.indexOf("FrameCompleted");
      if (foundIntended >= 0) intendedIdx = foundIntended;
      if (foundCompleted >= 0) completedIdx = foundCompleted;
      continue;
    }

    if (parts.length <= Math.max(intendedIdx, completedIdx)) continue;
    const flags = Number(parts[0]);
    const intendedNs = Number(parts[intendedIdx]);
    const completedNs = Number(parts[completedIdx]);
    if (!Number.isFinite(flags) || !Number.isFinite(intendedNs) || !Number.isFinite(completedNs)) {
      continue;
    }
    // Skip frames marked bogus/outlier or missing completion timestamp.
    if (flags < 0 || intendedNs <= 0 || completedNs <= intendedNs) continue;
    const ms = (completedNs - intendedNs) / 1_000_000;
    if (ms > 0 && ms < 2000) {
      durations.push(ms);
    }
  }

  return durations;
}

export function evaluateFrameBudget(
  frameDurationsMs: ReadonlyArray<number>,
  options: { readonly maxP95Ms?: number; readonly maxJankPct?: number } = {},
): FrameBudgetSummary {
  const maxP95Ms = options.maxP95Ms ?? FRAME_MS_120HZ;
  const maxJankPct = options.maxJankPct ?? 1.0;

  if (frameDurationsMs.length === 0) {
    return {
      frameCount: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      worstMs: 0,
      jankFrames: 0,
      jankPct: 0,
      missed120HzFrames: 0,
      missed120HzPct: 0,
      passed120Hz: false,
      passed60Hz: false,
      gateReasons: ["no-frames-captured"],
    };
  }

  const sorted = [...frameDurationsMs].sort((a, b) => a - b);
  const jankFrames = sorted.filter((ms) => ms > FRAME_MS_60HZ).length;
  const missed120HzFrames = sorted.filter((ms) => ms > FRAME_MS_120HZ).length;
  const jankPct = round2((jankFrames / sorted.length) * 100);
  const missed120HzPct = round2((missed120HzFrames / sorted.length) * 100);
  const p50Ms = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  const p99Ms = percentile(sorted, 99);
  const worstMs = round2(sorted[sorted.length - 1] ?? 0);

  const gateReasons: string[] = [];
  if (p95Ms > maxP95Ms) gateReasons.push(`p95-exceeded-120hz:${p95Ms}ms>${maxP95Ms}ms`);
  if (jankPct > maxJankPct) gateReasons.push(`jank-pct-exceeded:${jankPct}%>${maxJankPct}%`);

  return {
    frameCount: sorted.length,
    p50Ms,
    p95Ms,
    p99Ms,
    worstMs,
    jankFrames,
    jankPct,
    missed120HzFrames,
    missed120HzPct,
    passed120Hz: p95Ms <= maxP95Ms && jankPct <= maxJankPct,
    passed60Hz: p95Ms <= FRAME_MS_60HZ && jankPct <= maxJankPct,
    gateReasons,
  };
}
