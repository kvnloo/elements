import type {
  SparksExcludeInput,
  SparksExcludeResult,
  SparksIngestInput,
  SparksIngestResult,
  SparksListInput,
  SparksListResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import {
  appendCapturedSpark,
  defaultPassportPath,
  ensureCompanionToken,
  loadSparksSnapshot,
  readPassportSummary,
  setSparkExcluded,
  verifyCompanionTokenValue,
  type SparksStorePaths,
} from "./sparksState.ts";

export class SparksService extends Context.Service<
  SparksService,
  {
    readonly list: (input: SparksListInput) => Effect.Effect<SparksListResult>;
    readonly exclude: (input: SparksExcludeInput) => Effect.Effect<SparksExcludeResult>;
    readonly ingest: (input: SparksIngestInput) => Effect.Effect<SparksIngestResult>;
    readonly verifyCompanionToken: (candidate: string | undefined) => Effect.Effect<boolean>;
  }
>()("t3/sparks/SparksService") {}

/** Builds a SparksService bound to `paths` (for live server config or isolated test fixtures). */
export const makeWithPaths = Effect.fn("SparksService.makeWithPaths")(function* (
  paths: SparksStorePaths,
) {
  // Auto-generate `<baseDir>/sparks/companion.token` (0600) on first boot; never returned over RPC.
  yield* Effect.sync(() => ensureCompanionToken(paths.baseDir)).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not initialize sparks companion token", { cause }),
    ),
  );

  const list: SparksService["Service"]["list"] = Effect.fn("SparksService.list")(function* (input) {
    const nowMs = yield* Clock.currentTimeMillis;
    return yield* Effect.sync(() =>
      loadSparksSnapshot(paths, {
        nowMs,
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.sources === undefined ? {} : { sources: input.sources }),
        ...(input.includeExcluded === undefined ? {} : { includeExcluded: input.includeExcluded }),
      }),
    );
  });

  const exclude: SparksService["Service"]["exclude"] = Effect.fn("SparksService.exclude")(
    function* (input) {
      const excluded = yield* Effect.sync(() =>
        setSparkExcluded(paths.baseDir, input.sparkId, input.excluded ?? true),
      );
      return { sparkId: input.sparkId, excluded };
    },
  );

  const ingest: SparksService["Service"]["ingest"] = Effect.fn("SparksService.ingest")(
    function* (input) {
      const nowMs = yield* Clock.currentTimeMillis;
      return yield* Effect.sync(() => {
        const passport = readPassportSummary(
          paths.passportPath ?? defaultPassportPath(paths.homeDir),
        );
        return appendCapturedSpark(paths.baseDir, input, nowMs, passport);
      });
    },
  );

  const verifyCompanionToken: SparksService["Service"]["verifyCompanionToken"] = (candidate) =>
    Effect.sync(() => verifyCompanionTokenValue(paths.baseDir, candidate));

  return SparksService.of({ list, exclude, ingest, verifyCompanionToken });
});

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  return yield* makeWithPaths({
    baseDir: config.baseDir,
    companionPort: config.port,
  });
});

export const layer = Layer.effect(SparksService, make);
