/**
 * Hermes memory probe for profiling builds. Strictly inert unless the build sets
 * `EXPO_PUBLIC_Z0_MEMPROBE=1`: no timers, no listeners, nothing allocated. When on, it prints one
 * `Z0MEMPROBE {json}` line per call, which `adb logcat -s ReactNativeJS` shows in release builds
 * too: apps/mobile/babel.config.js and metro.config.js add no console-stripping plugin or minifier
 * drop_console, and babel-preset-expo does not strip console by default (grepped, not device-tested).
 */
export const MEMPROBE_SETTLE_MS = 12_000;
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

/** Test seam: restart the sequence counter. */
export function resetMemProbeSeq(): void {
  seq = 0;
}
