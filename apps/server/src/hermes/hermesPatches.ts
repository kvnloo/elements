/**
 * The Hermes patches this server ships, with several versions each for different Hermes commits
 * (`infra/hermes/patches.json`). State is read with `git apply --check` both ways, never recorded,
 * so it holds whoever touched the checkout last.
 */
import { HermesPatchId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export interface HermesPatchVersion {
  /** The Hermes commit this version was made and verified against. */
  readonly hermesCommit: string;
  readonly hermesCommitDate: string;
  /** Patch text, as `git apply` reads it. */
  readonly content: string;
}

export interface HermesPatchDefinition {
  readonly id: HermesPatchId;
  readonly title: string;
  readonly neededFor: string;
  /** Kept only so a checkout that has it can remove it: never applied, and listed only while applied. */
  readonly retired?: boolean;
  /** Newest first. */
  readonly versions: ReadonlyArray<HermesPatchVersion>;
}

/** Serializes everything that changes a Hermes checkout: updates and patches. */
export const HERMES_UPDATE_LOCK_KEY = "hermes";

/** A launcher is a few lines of shell; anything larger is the program itself. */
const LAUNCHER_MAX_BYTES = 64 * 1024;
const LAUNCHER_MAX_HOPS = 3;
const LAUNCHER_EXEC = /^\s*exec\s+["']?(\/[^\s"']+)/m;

/**
 * The git checkout a Hermes executable was installed from, or null. Follows `sh` launchers to
 * `<checkout>/venv/bin/hermes` or `<checkout>/.hermes/bin/hermes`; Nix, Docker, apt and pip
 * installs have none.
 */
export const resolveHermesGitCheckout = Effect.fn("resolveHermesGitCheckout")(function* (
  realCommandPath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let candidate = realCommandPath;
  for (let hop = 0; hop <= LAUNCHER_MAX_HOPS; hop++) {
    const checkoutRoot = path.dirname(path.dirname(path.dirname(candidate)));
    const isGitCheckout = yield* fileSystem
      .exists(path.join(checkoutRoot, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (isGitCheckout) return checkoutRoot;
    const script = yield* fileSystem.stat(candidate).pipe(
      Effect.flatMap((info) =>
        info.type === "File" && Number(info.size) <= LAUNCHER_MAX_BYTES
          ? fileSystem.readFileString(candidate)
          : Effect.succeed(""),
      ),
      Effect.orElseSucceed(() => ""),
    );
    const target = script.startsWith("#!") ? LAUNCHER_EXEC.exec(script)?.[1] : undefined;
    if (target === undefined) return null;
    candidate = yield* fileSystem.realPath(target).pipe(Effect.orElseSucceed(() => target));
  }
  return null;
});

// The ways of taking other applied patches out that are tried when picking
// the applied version: one per combination of their reversing versions.
// Every patch is read at once, so this keeps a full read to a few dozen git
// processes however many versions the manifest retains.
