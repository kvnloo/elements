/**
 * Thin client for the z0live Sparks feed (contract: kvnloo/z0live docs/SPARKS.md, v1).
 *
 * The broker owns history, ranking and redaction; this file only validates the shape it renders
 * and reports what the owner did. No history reading, scoring or prediction lives here. Any
 * network or shape failure is the same as `unconnected`: show nothing, never an error banner.
 */
import type { SparkItem, SparkSource } from "@t3tools/contracts";

import type { Z0Pairing } from "../pairing";

export type ZerSparksState = "ready" | "empty" | "unconnected";
export type ZerSparkEvent = "expand" | "tap" | "seed" | "dismiss";

export interface ZerSparkHero {
  readonly id: string;
  readonly hook: string;
  readonly kind: string;
  readonly thumbnailUrl: string | null;
  readonly glyph: string | null;
  readonly accent: string | null;
}

export interface ZerSparkCard {
  readonly id: string;
  readonly title: string;
  readonly seedPrompt: string;
  readonly kind: string;
  readonly sourceLabel: string | null;
  readonly url: string | null;
  readonly thumbnailUrl: string | null;
  readonly glyph: string | null;
  readonly accent: string | null;
}

export interface ZerSparksFeed {
  readonly state: ZerSparksState;
  readonly hero: ZerSparkHero | null;
  readonly cards: ReadonlyArray<ZerSparkCard>;
  readonly setupHint: string | null;
}

export const UNCONNECTED_FEED: ZerSparksFeed = {
  state: "unconnected",
  hero: null,
  cards: [],
  setupHint: null,
};

export const MAX_BURST_CARDS = 8;
export const MIN_BURST_CARDS = 4;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

function obj(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function httpUrl(value: unknown): string | null {
  const raw = str(value);
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? raw : null;
  } catch {
    return null;
  }
}

function accent(value: unknown): string | null {
  const raw = str(value);
  return raw !== null && /^#[\da-f]{6}$/iu.test(raw) ? raw : null;
}

function cue(raw: Record<string, unknown>) {
  const visual = obj(raw.visual_cue);
  return { glyph: str(visual?.glyph), accent: accent(visual?.accent) };
}

function parseHero(value: unknown): ZerSparkHero | null {
  const raw = obj(value);
  const id = str(raw?.id);
  if (raw === null || id === null) return null;
  const thumbnailUrl = httpUrl(raw.thumbnail_url);
  const { glyph, accent: color } = cue(raw);
  // The broker guarantees one of these; a hero with neither has nothing to draw.
  if (thumbnailUrl === null && glyph === null) return null;
  return {
    id,
    hook: str(raw.hook) ?? "",
    kind: str(obj(raw.source)?.kind) ?? "other",
    thumbnailUrl,
    glyph,
    accent: color,
  };
}

function parseCard(value: unknown): ZerSparkCard | null {
  const raw = obj(value);
  const id = str(raw?.id);
  const title = str(raw?.title);
  if (raw === null || id === null || title === null) return null;
  const source = obj(raw.source);
  const { glyph, accent: color } = cue(raw);
  return {
    id,
    title,
    seedPrompt: str(raw.seed_prompt) ?? title,
    kind: str(source?.kind) ?? "other",
    sourceLabel: str(source?.label),
    url: httpUrl(source?.url),
    thumbnailUrl: httpUrl(raw.thumbnail_url),
    glyph,
    accent: color,
  };
}

/** Validate `z0.sparks.recent.v1`. Anything unexpected degrades to `unconnected`. */
export function parseRecentSparks(body: unknown): ZerSparksFeed {
  const raw = obj(body);
  if (raw === null) return UNCONNECTED_FEED;
  if (raw.state === "empty") return { state: "empty", hero: null, cards: [], setupHint: null };
  if (raw.state !== "ready") {
    return { ...UNCONNECTED_FEED, setupHint: str(obj(raw.setup)?.hint) };
  }
  const hero = parseHero(raw.hero);
  const seen = new Set<string>();
  const cards: ZerSparkCard[] = [];
  for (const candidate of Array.isArray(raw.cards) ? raw.cards : []) {
    const card = parseCard(candidate);
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
    if (cards.length === MAX_BURST_CARDS) break;
  }
  if (hero === null || cards.length === 0) {
    return { state: "empty", hero: null, cards: [], setupHint: null };
  }
  return { state: "ready", hero, cards, setupHint: null };
}

export async function fetchRecentSparks(
  pairing: Z0Pairing | null,
  fetcher: Fetch = fetch,
): Promise<ZerSparksFeed> {
  if (pairing === null) return UNCONNECTED_FEED;
  try {
    const response = await fetcher(`${pairing.origin}/v1/sparks/recent?limit=${MAX_BURST_CARDS}`, {
      method: "GET",
      headers: { authorization: `Bearer ${pairing.token}` },
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
    if (!response.ok) return UNCONNECTED_FEED;
    return parseRecentSparks(await response.json());
  } catch {
    return UNCONNECTED_FEED;
  }
}

let eventCounter = 0;
function newEventId(): string {
  eventCounter += 1;
  return `${Date.now().toString(36)}-${eventCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface ZerSparkInteraction {
  readonly sparkId: string;
  readonly event: ZerSparkEvent;
  readonly position?: number;
  readonly cardIds?: ReadonlyArray<string>;
}

/** Fire-and-forget. A failure never blocks the UI. Resolves true when the broker recorded it. */
export async function postSparkInteraction(
  pairing: Z0Pairing | null,
  interaction: ZerSparkInteraction,
  fetcher: Fetch = fetch,
): Promise<boolean> {
  if (pairing === null) return false;
  const body: Record<string, unknown> = {
    spark_id: interaction.sparkId,
    event: interaction.event,
    event_id: newEventId(),
  };
  if (interaction.position !== undefined) {
    body.position = Math.min(63, Math.max(0, Math.trunc(interaction.position)));
  }
  if (interaction.cardIds !== undefined) body.card_ids = interaction.cardIds.slice(0, 8);
  try {
    const response = await fetcher(`${pairing.origin}/v1/sparks/interact`, {
      method: "POST",
      headers: { authorization: `Bearer ${pairing.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
    return response.ok;
  } catch {
    return false;
  }
}

const SOURCE_BY_KIND: Readonly<Record<string, SparkSource>> = {
  youtube: "youtube",
  x: "x",
  github: "github",
  web: "web",
  agent: "agent",
  passport: "passport",
};

/** Map a burst card onto the existing composer Spark chip so seeding reuses one code path. */
export function cardToSparkItem(card: ZerSparkCard, nowIso: string): SparkItem {
  return {
    id: card.id,
    source: SOURCE_BY_KIND[card.kind] ?? "browser",
    mediaKind: card.kind === "youtube" ? "video" : card.kind === "github" ? "repo" : "link",
    title: card.title,
    snippet: null,
    url: card.url,
    author: null,
    thumbnailUrl: card.thumbnailUrl,
    durationLabel: null,
    interactedAt: nowIso as SparkItem["interactedAt"],
    tags: [],
    promptSuggestions: [card.seedPrompt],
    privacyTier: "T1",
  };
}
