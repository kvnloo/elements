import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";

import {
  DirectoryReadError,
  installReaddirIsolation,
  isolatedReaddir,
  isolatedReaddirNames,
  isolatedReaddirRecursive,
} from "./IsolatedReaddir.ts";

const failure = (method: string, path: string, error: unknown) => {
  const cause = error instanceof DirectoryReadError ? error : undefined;
  const code = cause?.code ?? (error as { code?: string } | null)?.code;
  return PlatformError.systemError({
    _tag:
      code === "ENOENT"
        ? "NotFound"
        : code === "EACCES" || code === "EPERM"
          ? "PermissionDenied"
          : code === "ETIMEDOUT"
            ? "TimedOut"
            : code === "EBUSY" || code === "EAGAIN"
              ? "Busy"
              : "Unknown",
    module: "FileSystem",
    method,
    pathOrDescriptor: path,
    description: error instanceof Error ? error.message : String(error),
    cause: error,
  });
};

/**
 * Every directory listing made through the Effect `FileSystem` (93 call sites) leaves the
 * server's libuv pool and runs in a helper process, see `IsolatedReaddir.ts`. Other operations pass
 * through. Provide it on top of the Node file system.
 */
export const layerIsolatedDirectoryListing: Layer.Layer<
  FileSystem.FileSystem,
  never,
  FileSystem.FileSystem
> = Layer.effect(FileSystem.FileSystem)(
  Effect.gen(function* () {
    const base = yield* FileSystem.FileSystem;
    const executablePath = yield* HostProcess.ExecutablePath;
    const isExecutable = yield* HostProcess.IsExecutable;
    yield* Effect.acquireRelease(
      Effect.sync(() => installReaddirIsolation({ executablePath, isExecutable })),
      () => Effect.sync(() => installReaddirIsolation(undefined)),
    );
    return {
      ...base,
      readDirectory: Effect.fn("IsolatedFileSystem.readDirectory")(function* (path, options) {
        return yield* Effect.tryPromise({
          try: async () => [
            ...(options?.recursive
              ? await isolatedReaddirRecursive(path)
              : await isolatedReaddirNames(path)),
          ],
          catch: (error) => failure("readDirectory", path, error),
        });
      }),
      readDirectoryEntries: Effect.fn("IsolatedFileSystem.readDirectoryEntries")(function* (path) {
        return yield* Effect.tryPromise({
          try: async () =>
            (await isolatedReaddir(path)).map((entry) => ({
              name: entry.name,
              type: entry.isDirectory()
                ? ("Directory" as const)
                : entry.isSymbolicLink()
                  ? ("SymbolicLink" as const)
                  : entry.isFile()
                    ? ("File" as const)
                    : ("Unknown" as const),
            })),
          catch: (error) => failure("readDirectoryEntries", path, error),
        });
      }),
    };
  }),
);
