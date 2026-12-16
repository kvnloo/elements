/**
 * Inert unless EXPO_PUBLIC_Z0_MEMPROBE=1: no timers, no listeners, no allocations.
 * Logs `Z0MEMPROBE {json}` via console (no strip config found; not device-tested).
 */
export const MEMPROBE_SETTLE_MS = 12_000;
export const MEMPROBE_PERIOD_MS = 10_000;
export const MEMPROBE_PREFIX = "Z0MEMPROBE ";

interface HermesInternalLike {
  readonly getInstrumentedStats?: () => unknown;
  readonly getRuntimeProperties?: () => unknown;
}

let seq = 0;

/** Read per call (not cached at import) so tests can flip it; Metro inlines the literal at build. */
export function memProbeEnabled(): boolean {
  return process.env.EXPO_PUBLIC_Z0_MEMPROBE === "1";
}

/** Prints one probe line; no-op unless enabled. Keys Hermes does not report stay absent, never 0. */
export function emitMemProbe(label: string): void {
  if (!memProbeEnabled()) return;
  const hermes = (globalThis as { HermesInternal?: HermesInternalLike }).HermesInternal;
  let stats: unknown;
  let props: unknown;
  try {
    stats = hermes?.getInstrumentedStats?.();
    props = hermes?.getRuntimeProperties?.();
  } catch {
    // A probe must never take the app down.
  }
  seq += 1;
  console.log(MEMPROBE_PREFIX + JSON.stringify({ seq, label, stats, props }));
}

/** Arms the +12s settle sample. Returns a cancel function, or `undefined` (nothing armed) when disabled. */
export function armMemProbeSettle(): (() => void) | undefined {
  if (!memProbeEnabled()) return undefined;
  const handle = setTimeout(() => emitMemProbe("settle"), MEMPROBE_SETTLE_MS);
  return () => clearTimeout(handle);
}

/** Arms a `tick` sample every 10s so idle and fling arms both get a time series. Returns a cleanup, or `undefined` when disabled. */
export function armMemProbePeriodic(): (() => void) | undefined {
  if (!memProbeEnabled()) return undefined;
  const handle = setInterval(() => emitMemProbe("tick"), MEMPROBE_PERIOD_MS);
  return () => clearInterval(handle);
}

/** Test seam: restart the sequence counter. */
export function resetMemProbeSeq(): void {
  seq = 0;
}
