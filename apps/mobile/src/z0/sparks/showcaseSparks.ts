/**
 * Deterministic Recent Sparks for EXPO_PUBLIC_SHOWCASE=1 captures (R36 P0-2). Home reads sparks
 * through `useZerSparks -> loadPairing -> fetchRecentSparks`, so the showcase T3 environment's
 * sparks file never reached it and the calm canvas stayed on the unconnected hint.
 *
 * The raw inputs carry markdown/JSX on purpose: they go through the real `parseRecentSparks`
 * validator and the real `sanitizeSparkText` stripper, so a capture proves the pipeline, not a
 * pre-cleaned string. Nothing here runs unless the caller passes `showcase === true` AND there is
 * no live pairing.
 */
import { sanitizeSparkText } from "./sparkText";
import type { Z0Pairing } from "../pairing";
import { fetchRecentSparks, parseRecentSparks, type ZerSparksFeed } from "./zerSparks";

export const SHOWCASE_SPARKS_BODY = {
  schema: "z0.sparks.recent.v1",
  state: "ready",
  hero: {
    id: "showcase-hero",
    hook: "**Remote coding** that feels `local`",
    source: { kind: "agent" },
    visual_cue: { glyph: "✦", accent: "#d4a24c" },
  },
  cards: [
    {
      id: "showcase-1",
      title: "Ship the **offline** launch checklist",
      seed_prompt: "Draft the **offline** launch checklist",
      source: { kind: "agent", label: "Agent" },
      visual_cue: { glyph: "✦" },
    },
    {
      id: "showcase-2",
      title: "Refactor `useZerSparks` into a smaller hook",
      seed_prompt: "Refactor `useZerSparks` into a smaller hook",
      source: { kind: "github", label: "GitHub" },
      visual_cue: { glyph: "◆" },
    },
    {
      id: "showcase-3",
      title: "<Badge /> spacing on the Labs screen",
      seed_prompt: "Fix <Badge /> spacing on the Labs screen",
      source: { kind: "web", label: "Web" },
      visual_cue: { glyph: "●" },
    },
    {
      id: "showcase-4",
      title: "## Plan the **composer** swipe `undo` pass",
      seed_prompt: "Plan the **composer** swipe `undo` pass",
      source: { kind: "agent", label: "Agent" },
      visual_cue: { glyph: "▲" },
    },
  ],
} as const;

export function showcaseSparksFeed(): ZerSparksFeed {
  const parsed = parseRecentSparks(SHOWCASE_SPARKS_BODY);
  if (parsed.state !== "ready" || parsed.hero === null) return parsed;
  return {
    ...parsed,
    hero: { ...parsed.hero, hook: sanitizeSparkText(parsed.hero.hook) },
    cards: parsed.cards.map((card) => ({
      ...card,
      title: sanitizeSparkText(card.title),
      seedPrompt: sanitizeSparkText(card.seedPrompt),
    })),
  };
}

/** The showcase seed applies only to a showcase build with no live pairing. */
export function resolveShowcaseSparks(
  showcaseFlag: string | undefined,
  hasPairing: boolean,
): ZerSparksFeed | null {
  return showcaseFlag === "1" && !hasPairing ? showcaseSparksFeed() : null;
}

/** What `useZerSparks` loads: the showcase seed when allowed, otherwise the real broker feed. */
export async function loadSparksFeed(
  pairing: Z0Pairing | null,
  showcaseFlag: string | undefined = process.env.EXPO_PUBLIC_SHOWCASE,
  fetchFeed: (pairing: Z0Pairing | null) => Promise<ZerSparksFeed> = fetchRecentSparks,
): Promise<ZerSparksFeed> {
  return resolveShowcaseSparks(showcaseFlag, pairing !== null) ?? (await fetchFeed(pairing));
}
