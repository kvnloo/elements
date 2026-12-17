/**
 * Inert unless EXPO_PUBLIC_Z0_JS_PROFILE=1: `jsProfile(name, fn)` is `fn()` plus one string compare.
 * Enabled: wraps `fn` in an atrace section when `global.nativeTraceBeginSection` exists (Perfetto
 * `atrace_apps`) and logs one `Z0JSPROF {json}` line per call that took >= JS_PROFILE_MIN_MS.
 * Not device-tested: whether the global exists in the release APK is unverified (R59a section 7).
 */
export const JS_PROFILE_PREFIX = "Z0JSPROF ";
export const JS_PROFILE_MIN_MS = 1;
const TRACE_TAG_REACT = 1 << 13;

interface TraceGlobals {
  readonly nativeTraceBeginSection?: (tag: number, name: string) => void;
  readonly nativeTraceEndSection?: (tag: number) => void;
}

/** Read per call (not cached at import) so tests can flip it; Metro inlines the literal at build. */
export function jsProfileEnabled(): boolean {
  return process.env.EXPO_PUBLIC_Z0_JS_PROFILE === "1";
}

export function jsProfile<T>(name: string, fn: () => T): T {
  if (!jsProfileEnabled()) return fn();
  const trace = globalThis as TraceGlobals;
  const traced =
    typeof trace.nativeTraceBeginSection === "function" &&
    typeof trace.nativeTraceEndSection === "function";
  const start = Date.now();
  try {
    if (traced) trace.nativeTraceBeginSection?.(TRACE_TAG_REACT, name);
  } catch {
    // A probe must never take the app down.
  }
  try {
    return fn();
  } finally {
    try {
      if (traced) trace.nativeTraceEndSection?.(TRACE_TAG_REACT);
      const ms = Date.now() - start;
      if (ms >= JS_PROFILE_MIN_MS) {
        console.log(JS_PROFILE_PREFIX + JSON.stringify({ name, ms, traced, at: start }));
      }
    } catch {
      // ignore
    }
  }
}
