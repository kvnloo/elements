/**
 * Read-only multi-profile views of Hermes conversations (`default` plus every
 * `<HERMES_HOME>/profiles/<name>/state.db`). Reads on demand and never duplicates Hermes data
 * into T3 Code's database.
 */
import {
  HERMES_CHAT_LIST_MAX,
  HERMES_CHAT_TRANSCRIPT_MAX,
  type HermesChatConversation,
  type HermesChatListInput,
  type HermesChatListResult,
  type HermesChatMessage,
  type HermesChatTranscript,
  type HermesChatTranscriptInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  decodeProfileSessionKey,
  discoverHermesProfileDbs,
  readHermesChatConversations,
  readHermesChatTranscript,
  type HermesChatConversationRow,
  type HermesChatMessageRow,
} from "./hermesChatState.ts";

const DEFAULT_LIST_LIMIT = 80;
const DEFAULT_SINCE_DAYS = 30;

export class HermesChatService extends Context.Service<
  HermesChatService,
  {
    /** Conversations across all discovered Hermes profiles, newest activity first. */
    readonly list: (input: HermesChatListInput) => Effect.Effect<HermesChatListResult>;
    /** One conversation's newest messages across its compression chain. */
    readonly transcript: (input: HermesChatTranscriptInput) => Effect.Effect<HermesChatTranscript>;
  }
>()("t3/hermes/HermesChatService") {}

/** `HERMES_HOME` when set, otherwise `~/.hermes`. */
export function resolveHermesHome(
  environment: NodeJS.ProcessEnv = process.env,
  homedir: string = NodeOS.homedir(),
): string {
  const configured = environment["HERMES_HOME"]?.trim();
  if (!configured) return NodePath.join(homedir, ".hermes");
  if (configured === "~") return homedir;
  if (configured.startsWith("~/")) return NodePath.join(homedir, configured.slice(2));
  return configured;
}

const isoFromSeconds = (value: number): string => new Date(Math.round(value * 1000)).toISOString();

function conversationFrom(row: HermesChatConversationRow): HermesChatConversation {
  return { ...row, lastActivityAt: isoFromSeconds(row.lastActivityAt) };
}

function messageFrom(row: HermesChatMessageRow): HermesChatMessage {
  return { ...row, timestamp: isoFromSeconds(row.timestamp) };
}

const make = Effect.sync(() => {
  const resolveProfileDbs = Effect.sync(() => discoverHermesProfileDbs(resolveHermesHome()));

  const list: HermesChatService["Service"]["list"] = Effect.fn("HermesChatService.list")(
    function* (input) {
      const profileDbs = yield* resolveProfileDbs;
      if (profileDbs.length === 0) {
        return { availability: "hermes-off" as const, conversations: [], profiles: [] };
      }
      const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
      const sinceSeconds = nowSeconds - (input.sinceDays ?? DEFAULT_SINCE_DAYS) * 86_400;
      const totalLimit = Math.min(input.limit ?? DEFAULT_LIST_LIMIT, HERMES_CHAT_LIST_MAX);
      const requestedProfile = input.profile?.trim();
      const targetDbs = requestedProfile
        ? profileDbs.filter((entry) => entry.profile === requestedProfile)
        : profileDbs;
      const perProfileLimit = requestedProfile
        ? totalLimit
        : Math.max(12, Math.min(totalLimit, 40));

      const merged = yield* Effect.sync(() => {
        const all: HermesChatConversationRow[] = [];
        let readableCount = 0;
        for (const entry of targetDbs) {
          const rows = readHermesChatConversations(entry.dbPath, {
            profile: entry.profile,
            sinceSeconds,
            limit: perProfileLimit,
            includeKanban: input.includeKanban ?? true,
            nowSeconds,
          });
          if (rows !== null) {
            readableCount += 1;
            all.push(...rows);
          }
        }
        all.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
        return { readableCount, rows: all.slice(0, totalLimit) };
      });

      const profiles = profileDbs.map((entry) => entry.profile);
      if (targetDbs.length > 0 && merged.readableCount === 0) {
        return { availability: "unavailable" as const, conversations: [], profiles };
      }
      return {
        availability: "ready" as const,
        conversations: merged.rows.map(conversationFrom),
        profiles,
      };
    },
  );

  const transcript: HermesChatService["Service"]["transcript"] = Effect.fn(
    "HermesChatService.transcript",
  )(function* (input) {
    const empty = { conversation: null, messages: [], truncated: false };
    const profileDbs = yield* resolveProfileDbs;
    if (profileDbs.length === 0) return { availability: "hermes-off" as const, ...empty };

    const { profile } = decodeProfileSessionKey(input.sessionKey);
    const target = profileDbs.find((entry) => entry.profile === profile);
    if (!target) return { availability: "ready" as const, ...empty };

    const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
    const limit = Math.min(input.limit ?? HERMES_CHAT_TRANSCRIPT_MAX, HERMES_CHAT_TRANSCRIPT_MAX);
    const read = yield* Effect.sync(() =>
      readHermesChatTranscript(target.dbPath, input.sessionKey, limit, {
        profile: target.profile,
        nowSeconds,
      }),
    );
    if (read === null) return { availability: "unavailable" as const, ...empty };
    return {
      availability: "ready" as const,
      conversation: read.conversation === null ? null : conversationFrom(read.conversation),
      messages: read.messages.map(messageFrom),
      truncated: read.truncated,
    };
  });

  return HermesChatService.of({ list, transcript });
});

export const layer = Layer.effect(HermesChatService, make);
