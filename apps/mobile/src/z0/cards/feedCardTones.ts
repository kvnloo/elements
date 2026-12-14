import type { Tone } from "@t3tools/z0-cards/envelope";

/**
 * Status-dot fills. `bg-warning` / `bg-danger` are pale container tints (about 1.0 to 1.2:1 against
 * `bg-card-alt` in every theme), so a dot painted with them vanishes. The `-foreground` and
 * `primary-text` tokens are the solid indicator inks; feedCardTones.test.ts pins each at >= 3.0:1.
 */
export const TONE_DOT: Readonly<Record<Tone, string>> = {
  neutral: "bg-foreground-secondary",
  good: "bg-primary-text",
  warn: "bg-warning-foreground",
  bad: "bg-danger-foreground",
};

/** The receipt-edge dot: verified is the `good` ink, unverified the `warn` ink. */
export const RECEIPT_DOT = { verified: TONE_DOT.good, unverified: TONE_DOT.warn } as const;

/** Outline for the secondary (Decline) pill: its own fill is invisible against the card. */
export const SECONDARY_PILL_OUTLINE = "self-start rounded-full border border-foreground-secondary";
