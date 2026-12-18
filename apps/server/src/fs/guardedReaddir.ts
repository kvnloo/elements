// @effect-diagnostics nodeBuiltinImport:off extendsNativeError:off globalTimers:off - a promise-level guard around libuv readdir; no Effect runtime here
import type * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

/**
 * Caps in-flight readdirs (extra calls queue) and abandons a call after a deadline. Stuck
 * directories keep their slot until the OS returns, so they can never pin the whole libuv pool.
 */
export const MAX_IN_FLIGHT_READDIRS = 2;
export const READDIR_DEADLINE_MS = 2_000;

let inFlight = 0;
const waiting: Array<() => void> = [];

/** Test hook: the number of readdirs the guard currently counts. */
export const inFlightReaddirs = (): number => inFlight;

export class ReaddirTimeoutError extends Error {
  override readonly name = "ReaddirTimeoutError";
}

const release = () => {
  inFlight--;
  waiting.shift()?.();
};

/**
 * Reads run at most MAX_IN_FLIGHT_READDIRS at a time; extra calls queue. The deadline covers
 * queueing plus the read, so callers behind stuck directories fail fast instead of waiting forever.
 */
export function guardedReaddirWithTypes(
  directory: string,
  reader: (directory: string) => Promise<NodeFS.Dirent[]> = (target) =>
    NodeFSP.readdir(target, { withFileTypes: true }),
): Promise<NodeFS.Dirent[]> {
  return new Promise<NodeFS.Dirent[]>((resolve, reject) => {
    let expired = false;
    let wake: (() => void) | undefined;
    const timer = setTimeout(() => {
      expired = true;
      if (wake) {
        const index = waiting.indexOf(wake);
        if (index !== -1) waiting.splice(index, 1);
      }
      reject(new ReaddirTimeoutError(`Directory read timed out: ${directory}`));
    }, READDIR_DEADLINE_MS);
    const start = () => {
      if (expired) {
        return;
      }
      inFlight++;
      // The slot is freed when the OS call returns, not when we stop waiting for it.
      reader(directory).then(
        (value) => {
          release();
          clearTimeout(timer);
          if (!expired) resolve(value);
        },
        (error: unknown) => {
          release();
          clearTimeout(timer);
          if (!expired) reject(error);
        },
      );
    };
    if (inFlight < MAX_IN_FLIGHT_READDIRS) {
      start();
    } else {
      wake = start;
      waiting.push(start);
    }
  });
}
