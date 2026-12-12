/* oxlint-disable t3code/no-untranslated-copy -- showcase-only fixture copy gated by EXPO_PUBLIC_SHOWCASE; English-only. */
/** Showcase-only Home sparks: raw markdown/JSX goes through the real parse + strip, only without a pairing. */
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
    visual_cue: { glyph: "✦" },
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
