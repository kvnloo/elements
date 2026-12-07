/**
 * Read-only local personal sparks ("Recent Interactions -> What does this inspire you to create?")
 * projected from existing local stores (`taste-atlas`, `AgentsView`, `recall/gh.json`, `PASSPORT.md`,
 * and localhost browser companion captures). Never copies raw private corpora into T3's SQLite DB.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Maximum spark cards returned per list call. */
export const SPARKS_LIST_MAX = 100;

export const SparkSource = Schema.Literals([
  "x",
  "youtube",
  "github",
  "browser",
  "agent",
  "passport",
  "obsidian",
  "web",
]);
export type SparkSource = typeof SparkSource.Type;

export const SparkMediaKind = Schema.Literals([
  "post",
  "video",
  "repo",
  "bookmark",
  "note",
  "link",
]);
export type SparkMediaKind = typeof SparkMediaKind.Type;

export const SparkPrivacyTier = Schema.Literals(["T0", "T1", "T2"]);
export type SparkPrivacyTier = typeof SparkPrivacyTier.Type;

export const SparkItem = Schema.Struct({
  /** Stable deterministic ID for deduplication and 1-tap exclusion. */
  id: TrimmedNonEmptyString,
  source: SparkSource,
  mediaKind: SparkMediaKind,
  title: TrimmedNonEmptyString,
  snippet: Schema.NullOr(Schema.String),
  url: Schema.NullOr(TrimmedNonEmptyString),
  author: Schema.NullOr(Schema.String),
  thumbnailUrl: Schema.NullOr(TrimmedNonEmptyString),
  durationLabel: Schema.NullOr(Schema.String),
  interactedAt: IsoDateTime,
  tags: ForwardCompatibleArray(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Passport-grounded creation prompts tailored to this spark. */
  promptSuggestions: ForwardCompatibleArray(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  privacyTier: SparkPrivacyTier.pipe(Schema.withDecodingDefault(Effect.succeed("T1" as const))),
});
export type SparkItem = typeof SparkItem.Type;

export const SparkPassportSummary = Schema.Struct({
  memoryCount: NonNegativeInt,
  tasteCount: NonNegativeInt,
  ruleCount: NonNegativeInt,
  topFocuses: ForwardCompatibleArray(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
});
export type SparkPassportSummary = typeof SparkPassportSummary.Type;

export const SparksAvailability = Schema.Literals(["ready", "empty", "unavailable"]);
export type SparksAvailability = typeof SparksAvailability.Type;

export const SparksListInput = Schema.Struct({
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: SPARKS_LIST_MAX })),
  ),
  sources: Schema.optional(Schema.Array(SparkSource)),
  includeExcluded: Schema.optional(Schema.Boolean),
});
export type SparksListInput = typeof SparksListInput.Type;

export const SparksListResult = Schema.Struct({
  availability: SparksAvailability,
  sparks: ForwardCompatibleArray(SparkItem),
  connectedSources: ForwardCompatibleArray(SparkSource).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  passportSummary: Schema.NullOr(SparkPassportSummary),
  /** Localhost URL hint for the optional browser companion extension (never includes tokens). */
  companionEndpointHint: Schema.NullOr(Schema.String),
});
export type SparksListResult = typeof SparksListResult.Type;

export const SparksExcludeInput = Schema.Struct({
  sparkId: TrimmedNonEmptyString,
  excluded: Schema.optional(Schema.Boolean),
});
export type SparksExcludeInput = typeof SparksExcludeInput.Type;

export const SparksExcludeResult = Schema.Struct({
  sparkId: TrimmedNonEmptyString,
  excluded: Schema.Boolean,
});
export type SparksExcludeResult = typeof SparksExcludeResult.Type;

export const SparksIngestInput = Schema.Struct({
  source: SparkSource,
  mediaKind: Schema.optional(SparkMediaKind),
  title: TrimmedNonEmptyString,
  url: Schema.optional(TrimmedNonEmptyString),
  snippet: Schema.optional(Schema.String),
  author: Schema.optional(Schema.String),
  thumbnailUrl: Schema.optional(TrimmedNonEmptyString),
  durationLabel: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  privacyTier: Schema.optional(SparkPrivacyTier),
});
export type SparksIngestInput = typeof SparksIngestInput.Type;

export const SparksIngestResult = Schema.Struct({
  spark: SparkItem,
  deduplicated: Schema.Boolean,
});
export type SparksIngestResult = typeof SparksIngestResult.Type;
