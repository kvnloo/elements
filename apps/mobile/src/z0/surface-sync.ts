/**
 * z0live `/v1/surface/*` client (Cast / Follow Me). RN fetch cannot stream SSE, so `follow`
 * long-polls `/v1/surface/focus?after=N&wait=25`, which z0live wakes on the cast.
 * The pairing bearer goes in the Authorization header only: never in a URL or a log.
 */
import { Schema } from "effect";

import type { Z0Pairing } from "./pairing";

export type Surface = "elements" | "ripple" | "taku" | "phone";

/** Canonical attention state. `updated_at` and `actor` are stamped by z0live. */
export interface AttentionState {
  readonly surface: Surface;
  readonly thread_id?: string;
  readonly pr_url?: string;
  readonly repo?: string;
  readonly artifact_url?: string;
  readonly board?: string;
  readonly title?: string;
  readonly updated_at?: number;
  readonly actor?: string;
}

export type FocusTarget = Omit<AttentionState, "surface" | "updated_at" | "actor">;

export interface SurfaceEvent {
  readonly id: number;
  readonly kind: "focus" | "cast";
  readonly target: Surface;
  readonly from?: Surface;
  readonly state: AttentionState;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const THREAD = /^[A-Za-z0-9][A-Za-z0-9_:.-]{0,199}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const PR_URL =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#]\S*)?$/;
const URL_RE = /^https?:\/\/[^\s<>"'\\]{1,1990}$/;
const SURFACES: readonly Surface[] = ["elements", "ripple", "taku", "phone"];

/** Keep only fields z0live accepts; drop anything malformed instead of earning a 400. */
export function toFocusTarget(input: unknown): FocusTarget | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const raw = input as Record<string, unknown>;
  const pick = (key: string, re: RegExp): string | undefined => {
    const value = raw[key];
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return re.test(trimmed) ? trimmed : undefined;
  };
  const out: Record<string, string> = {};
  const thread = pick("thread_id", THREAD);
  if (thread && !thread.startsWith("draft:")) out.thread_id = thread;
  const pr = pick("pr_url", PR_URL);
  if (pr) out.pr_url = pr;
  const repo = pick("repo", REPO) ?? (pr ? PR_URL.exec(pr)?.[1] : undefined);
  if (repo) out.repo = repo;
  const artifact = pick("artifact_url", URL_RE);
  if (artifact) out.artifact_url = artifact;
  const board = pick("board", THREAD);
  if (board) out.board = board;
  if (Object.keys(out).length === 0) return undefined;
  if (typeof raw.title === "string" && raw.title.trim())
    out.title = raw.title.trim().replace(/\s+/g, " ").slice(0, 200);
  return out as FocusTarget;
}

function isSurfaceEvent(value: unknown): value is SurfaceEvent {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  const state = e.state as Record<string, unknown> | undefined;
  return (
    typeof e.id === "number" &&
    (e.kind === "focus" || e.kind === "cast") &&
    SURFACES.includes(e.target as Surface) &&
    typeof state === "object" &&
    state !== null &&
    state.surface === e.target
  );
}

export class SurfaceSyncError extends Schema.TaggedError<SurfaceSyncError>()("SurfaceSyncError", {
  message: Schema.String,
  status: Schema.optional(Schema.Number),
}) {
  static of(message: string, status?: number) {
    return new this(status === undefined ? { message } : { message, status });
  }
}
export const isSurfaceSyncError = Schema.is(SurfaceSyncError);

export interface SurfaceSyncOptions {
  readonly fetcher?: Fetch;
  /** Coalesce rapid focus changes (scrolling through threads) into one publish. */
  readonly debounceMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

export interface SurfaceSync {
  /** Publish what the phone is showing. Identical repeats are skipped; bursts are debounced. */
  publishFocus(target: FocusTarget | undefined): void;
  /** Send `target` (default: what the phone shows now) to the Ripple Desk. */
  castToRipple(target?: FocusTarget): Promise<SurfaceEvent["state"]>;
  /** Pull Ripple's current focus onto the phone. */
  pullToPhone(): Promise<SurfaceEvent["state"]>;
  /** Long-poll casts aimed at the phone. Returns a stop function. */
  follow(onCast: (state: AttentionState, from?: Surface) => void): () => void;
  /** Flush a pending debounced publish now. */
  flush(): Promise<void>;
  dispose(): void;
}

export function createSurfaceSync(
  pairing: Z0Pairing,
  options: SurfaceSyncOptions = {},
): SurfaceSync {
  const fetcher = options.fetcher ?? fetch;
  const debounceMs = options.debounceMs ?? 250;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let current: FocusTarget | undefined;
  let published = "";
  let pending: unknown;
  let disposed = false;
  const stops = new Set<() => void>();

  const call = async (path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> => {
    const response = await fetcher(`${pairing.origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ?? AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) {
      const detail = await response
        .json()
        .then((d: unknown) =>
          typeof d === "object" &&
          d !== null &&
          typeof (d as { error?: unknown }).error === "string"
            ? (d as { error: string }).error
            : "",
        )
        .catch(() => "");
      throw SurfaceSyncError.of(
        response.status === 401 || response.status === 403
          ? "z0live rejected this device. Pair again."
          : response.status === 404 && path === "/v1/surface/cast"
            ? "Nothing is focused to cast yet."
            : detail || `z0live surface error (${response.status})`,
        response.status,
      );
    }
    return response.json();
  };

  const send = async (): Promise<void> => {
    pending = undefined;
    if (!current || disposed) return;
    const key = JSON.stringify(current);
    if (key === published) return;
    published = key;
    try {
      await call("/v1/surface/focus", { surface: "elements", ...current });
    } catch {
      published = ""; // retry on the next change; focus is best-effort
    }
  };

  const stateOf = (result: unknown): AttentionState => {
    const state = (result as { state?: unknown } | null)?.state;
    if (typeof state !== "object" || state === null) throw SurfaceSyncError.of("bad z0live reply");
    return state as AttentionState;
  };

  return {
    publishFocus(target) {
      const clean = toFocusTarget(target);
      if (!clean || disposed) return;
      current = clean;
      if (JSON.stringify(clean) === published) return;
      if (pending !== undefined) clearTimer(pending);
      pending = setTimer(() => void send(), debounceMs);
    },
    async flush() {
      if (pending !== undefined) clearTimer(pending);
      await send();
    },
    async castToRipple(target) {
      const clean = target === undefined ? current : toFocusTarget(target);
      if (!clean) throw SurfaceSyncError.of("Nothing is focused to cast yet.");
      return stateOf(
        await call("/v1/surface/cast", {
          target: "ripple",
          state: { surface: "elements", ...clean },
        }),
      );
    },
    async pullToPhone() {
      return stateOf(await call("/v1/surface/cast", { target: "elements", from: "ripple" }));
    },
    follow(onCast) {
      let stopped = false;
      let controller: AbortController | undefined;
      const stop = () => {
        stopped = true;
        controller?.abort();
        stops.delete(stop);
      };
      stops.add(stop);
      const live = () => !stopped && !disposed;
      void (async () => {
        let after: number | undefined;
        let backoff = 500;
        while (live()) {
          controller = new AbortController();
          const timeout = setTimer(() => controller?.abort(), 40_000);
          try {
            const query = after === undefined ? "" : `&after=${after}&wait=25`;
            const body = (await call(
              `/v1/surface/focus?surface=elements${query}`,
              undefined,
              controller.signal,
            )) as {
              version?: unknown;
              events?: unknown;
            };
            if (typeof body.version === "number") {
              const events = Array.isArray(body.events) ? body.events.filter(isSurfaceEvent) : [];
              for (const event of events)
                if (
                  after !== undefined &&
                  event.kind === "cast" &&
                  event.target === "elements" &&
                  !stopped
                )
                  onCast(event.state, event.from);
              after = body.version;
            }
            backoff = 500;
          } catch (error) {
            if (!live()) break;
            if (isSurfaceSyncError(error) && (error.status === 401 || error.status === 403)) break;
            await new Promise((resolve) => setTimer(() => resolve(undefined), backoff));
            backoff = Math.min(backoff * 2, 15_000);
          } finally {
            clearTimer(timeout);
          }
        }
      })();
      return stop;
    },
    dispose() {
      disposed = true;
      if (pending !== undefined) clearTimer(pending);
      for (const stop of Array.from(stops)) stop();
    },
  };
}
