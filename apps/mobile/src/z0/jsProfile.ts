/**
 * Inert unless EXPO_PUBLIC_Z0_JS_PROFILE=1 (Metro inlines it): off means pass-through, no native calls or logs.
 * On: atrace slice via nativeTraceBeginSection, else the Z0Trace module; calls are summed into Z0JSPROF lines.
 * JS-thread only; never call from a UI worklet.
 * Tier 1b: the Z0Trace expo module backs the slices when Hermes lacks nativeTraceBeginSection.
 */
import { requireOptionalNativeModule } from "expo";
import type { ReactNode } from "react";

export const JS_PROFILE_PREFIX = "Z0JSPROF ";
/** A single call at least this slow is also logged on its own, with a wall-clock stamp. */
export const JS_PROFILE_SLOW_MS = 4;
export const JS_PROFILE_FLUSH_MS = 1000;
export const JS_PROFILE_MAX_SECTIONS = 64;
const TRACE_TAG_REACT = 1 << 13;

const ENABLED = process.env.EXPO_PUBLIC_Z0_JS_PROFILE === "1";
const HERMES_DUMP_PATH = process.env.EXPO_PUBLIC_Z0_JS_PROFILE_HERMES_DUMP ?? "";
const HERMES_DUMP_AFTER = 15;

interface Z0TraceNative {
  beginSection(name: string): void;
  endSection(): void;
}
interface TraceGlobals {
  readonly nativeTraceBeginSection?: (tag: number, name: string) => void;
  readonly nativeTraceEndSection?: (tag: number) => void;
}
interface HermesProfilerApi {
  readonly enableSamplingProfiler?: () => void;
  readonly dumpSampledTraceToFile?: (path: string) => void;
}
interface SectionStat {
  count: number;
  totalMs: number;
  maxMs: number;
}
export interface TraceBackend {
  readonly begin: (name: string) => void;
  readonly end: () => void;
}

const now = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

const stats = new Map<string, SectionStat>();
let backend: TraceBackend | null = null;
let booted = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let windowStart = 0;
let dragTriggers = 0;

function resolveBackend(): {
  backend: TraceBackend | null;
  nativeTrace: boolean;
  z0Trace: boolean;
} {
  const globals = globalThis as TraceGlobals;
  const nativeTrace =
    typeof globals.nativeTraceBeginSection === "function" &&
    typeof globals.nativeTraceEndSection === "function";
  let z0: Z0TraceNative | null = null;
  try {
    z0 = requireOptionalNativeModule<Z0TraceNative>("Z0Trace");
  } catch {
    z0 = null;
  }
  const z0Trace = z0 !== null && typeof z0.beginSection === "function";
  if (nativeTrace) {
    return {
      backend: {
        begin: (name) => globals.nativeTraceBeginSection?.(TRACE_TAG_REACT, name),
        end: () => globals.nativeTraceEndSection?.(TRACE_TAG_REACT),
      },
      nativeTrace,
      z0Trace,
    };
  }
  if (z0Trace && z0) {
    const native = z0;
    return {
      backend: { begin: (name) => native.beginSection(name), end: () => native.endSection() },
      nativeTrace,
      z0Trace,
    };
  }
  return { backend: null, nativeTrace, z0Trace };
}

function hermesApi(): HermesProfilerApi | null {
  const api = (globalThis as { HermesInternal?: HermesProfilerApi }).HermesInternal;
  return api ?? null;
}

/** Logs the one-time boot line. Idempotent; called lazily by the first section. */
export function initJsProfile(): void {
  if (!ENABLED || booted) return;
  booted = true;
  const resolved = resolveBackend();
  backend = resolved.backend;
  const hermes = hermesApi();
  const hermesProfiler =
    typeof hermes?.enableSamplingProfiler === "function" &&
    typeof hermes?.dumpSampledTraceToFile === "function";
  if (hermesProfiler && HERMES_DUMP_PATH !== "") {
    try {
      hermes?.enableSamplingProfiler?.();
    } catch {
      // A probe must never take the app down.
    }
  }
  console.log(
    JS_PROFILE_PREFIX +
      JSON.stringify({
        boot: true,
        nativeTrace: resolved.nativeTrace,
        z0Trace: resolved.z0Trace,
        hermesProfiler,
      }),
  );
}

function summarize(): string {
  const sections: Record<string, { n: number; ms: number; max: number }> = {};
  for (const [name, stat] of stats) {
    sections[name] = {
      n: stat.count,
      ms: Math.round(stat.totalMs * 100) / 100,
      max: Math.round(stat.maxMs * 100) / 100,
    };
  }
  return (
    JS_PROFILE_PREFIX +
    JSON.stringify({
      summary: true,
      at: Date.now(),
      windowMs: Math.round(now() - windowStart),
      sections,
    })
  );
}

/** Emits the pending per-section table as one line and clears it. */
export function flushJsProfile(): void {
  if (!ENABLED) return;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (stats.size === 0) return;
  const line = summarize();
  stats.clear();
  try {
    console.log(line);
  } catch {
    // ignore
  }
}

function record(name: string, ms: number): void {
  let stat = stats.get(name);
  if (stat === undefined) {
    if (stats.size >= JS_PROFILE_MAX_SECTIONS) return;
    stat = { count: 0, totalMs: 0, maxMs: 0 };
    stats.set(name, stat);
  }
  stat.count += 1;
  stat.totalMs += ms;
  if (ms > stat.maxMs) stat.maxMs = ms;
  if (flushTimer === null) {
    windowStart = now() - ms;
    flushTimer = setTimeout(flushJsProfile, JS_PROFILE_FLUSH_MS);
  }
}

function maybeDumpHermes(name: string): void {
  if (HERMES_DUMP_PATH === "" || name !== "home.scrollBeginDrag") return;
  dragTriggers += 1;
  if (dragTriggers !== HERMES_DUMP_AFTER) return;
  try {
    hermesApi()?.dumpSampledTraceToFile?.(HERMES_DUMP_PATH);
    console.log(JS_PROFILE_PREFIX + JSON.stringify({ hermesDump: HERMES_DUMP_PATH }));
  } catch {
    // ignore
  }
}

function profiled<T>(name: string, fn: () => T): T {
  if (!booted) initJsProfile();
  const traceName = name.length > 127 ? name.slice(0, 127) : name;
  let opened = false;
  try {
    if (backend !== null) {
      backend.begin(traceName);
      opened = true;
    }
  } catch {
    // A probe must never take the app down.
  }
  const start = now();
  try {
    return fn();
  } finally {
    const ms = now() - start;
    try {
      if (opened) backend?.end();
      record(name, ms);
      maybeDumpHermes(name);
      if (ms >= JS_PROFILE_SLOW_MS) {
        console.log(
          JS_PROFILE_PREFIX +
            JSON.stringify({
              name,
              ms: Math.round(ms * 100) / 100,
              at: Date.now(),
              traced: opened,
            }),
        );
      }
    } catch {
      // ignore
    }
  }
}

function passThrough<T>(_name: string, fn: () => T): T {
  return fn();
}

/** `fn()` with a trace slice and a timing sample around it when the flag is on. */
export const jsProfile: <T>(name: string, fn: () => T) => T = ENABLED ? profiled : passThrough;

export const jsProfileEnabled = (): boolean => ENABLED;

/**
 * Wraps a component so each render body (children excluded) is a `name` trace slice and a timing
 * sample. With the flag off it returns the component itself, so there is no wrapper, closure or hook.
 */
export const jsProfileRender: <P>(
  name: string,
  component: (props: P) => ReactNode,
) => (props: P) => ReactNode = ENABLED
  ? function jsProfileRenderOn<P>(name: string, component: (props: P) => ReactNode) {
      return (props: P): ReactNode => profiled(name, () => component(props));
    }
  : function jsProfileRenderOff<P>(_name: string, component: (props: P) => ReactNode) {
      return component;
    };
