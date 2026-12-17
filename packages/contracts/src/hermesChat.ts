/**
 * Read-only views of Hermes conversations across all local Hermes profiles (`default`, `tek`,
 * `poteto`, `pc`, `matt`, `director`, ...), covering gateway chats (Telegram/Discord/Slack) and
 * local GUI/TUI/CLI/kanban sessions. Transcripts are read on demand from `state.db` and never
 * duplicated into T3 Code's database.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  NonNegativeInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Most recent conversations one list returns. */
export const HERMES_CHAT_LIST_MAX = 200;
/** Newest messages one transcript read returns; older ones are dropped first. */
export const HERMES_CHAT_TRANSCRIPT_MAX = 500;

/** `hermes-off`: no Hermes home or store found. `unavailable`: store could not be read. */
export const HermesChatAvailability = Schema.Literals(["ready", "hermes-off", "unavailable"]);
export type HermesChatAvailability = typeof HermesChatAvailability.Type;

export const HermesChatConversation = Schema.Struct({
  /** Stable conversation key (namespaced with `profile:<name>:` for non-default profiles). */
  sessionKey: TrimmedNonEmptyString,
  /** Hermes profile / bot name owning this conversation (e.g. `default`, `tek`, `poteto`). */
  profile: TrimmedNonEmptyString.pipe(Schema.withDecodingDefault(Effect.succeed("default"))),
  /** The platform's name for the chat, e.g. `Server / #channel / thread`. */
  displayName: Schema.NullOr(Schema.String),
  /** Hermes's own title for the newest session. */
  title: Schema.NullOr(Schema.String),
  /** Who Hermes talks to, for channel and DM conversations. */
  userName: Schema.NullOr(Schema.String),
  /** Hermes session source / channel: `telegram`, `discord`, `gui`, `tui`, `local`, `kanban`, ... */
  platform: TrimmedNonEmptyString,
  /** `group`, `thread`, `dm`, ... as the platform reports it. */
  chatType: Schema.NullOr(Schema.String),
  lastActivityAt: IsoDateTime,
  /** Stored user, assistant, and tool rows across the conversation. */
  messageCount: NonNegativeInt,
  latestMessagePreview: Schema.NullOr(Schema.String),
  /** True when the session has not ended and was active recently. */
  running: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
});
export type HermesChatConversation = typeof HermesChatConversation.Type;

export const HermesChatListInput = Schema.Struct({
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: HERMES_CHAT_LIST_MAX })),
  ),
  /** Only conversations active in this many days; 30 when omitted. */
  sinceDays: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
  /** Restrict results to a single Hermes profile / bot name. */
  profile: Schema.optional(TrimmedNonEmptyString),
  /** Include kanban worker sessions; defaults to true. */
  includeKanban: Schema.optional(Schema.Boolean),
});
export type HermesChatListInput = typeof HermesChatListInput.Type;

export const HermesChatListResult = Schema.Struct({
  availability: HermesChatAvailability,
  /** Newest activity first across all discovered profiles. */
  conversations: ForwardCompatibleArray(HermesChatConversation),
  /** All discovered Hermes profile names with readable stores. */
  profiles: ForwardCompatibleArray(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
});
export type HermesChatListResult = typeof HermesChatListResult.Type;

export const HermesChatMessageRole = Schema.Literals(["user", "assistant", "tool"]);
export type HermesChatMessageRole = typeof HermesChatMessageRole.Type;

export const HermesChatMessage = Schema.Struct({
  /** Hermes's message row id, unique within a profile store. */
  id: NonNegativeInt,
  /** The Hermes session the message belongs to. */
  sessionId: TrimmedNonEmptyString,
  role: HermesChatMessageRole,
  /**
   * The message as the person wrote it, without the reply and channel context
   * Hermes adds for the model. A `tool` message is a one-line summary.
   */
  text: Schema.String,
  /** The message it replies to, abridged, when the platform said so. */
  replyTo: Schema.NullOr(Schema.String),
  /** Tool names for a `tool` message. */
  toolName: Schema.NullOr(Schema.String),
  timestamp: IsoDateTime,
});
export type HermesChatMessage = typeof HermesChatMessage.Type;

export const HermesChatTranscriptInput = Schema.Struct({
  sessionKey: TrimmedNonEmptyString,
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: HERMES_CHAT_TRANSCRIPT_MAX })),
  ),
});
export type HermesChatTranscriptInput = typeof HermesChatTranscriptInput.Type;

export const HermesChatTranscript = Schema.Struct({
  availability: HermesChatAvailability,
  /** Null when no conversation has this key. */
  conversation: Schema.NullOr(HermesChatConversation),
  /** Oldest first. */
  messages: ForwardCompatibleArray(HermesChatMessage),
  /** Older messages exist beyond the limit. */
  truncated: Schema.Boolean,
});
export type HermesChatTranscript = typeof HermesChatTranscript.Type;
