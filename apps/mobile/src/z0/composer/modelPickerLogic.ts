/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
export type ModelFamily = "all" | "claude" | "openai" | "google" | "hermes" | "pi" | "omp" | "rlm";

export const MODEL_FAMILY_CHIPS: ReadonlyArray<{ readonly id: ModelFamily; readonly label: string }> =
  [
    { id: "all", label: "All" },
    { id: "claude", label: "Claude" },
    { id: "openai", label: "OpenAI" },
    { id: "google", label: "Google" },
    { id: "hermes", label: "Hermes" },
    { id: "pi", label: "Pi" },
    { id: "omp", label: "OMP" },
    { id: "rlm", label: "RLM" },
  ];

const FAMILY_PATTERNS: ReadonlyArray<readonly [Exclude<ModelFamily, "all">, RegExp]> = [
  ["claude", /claude|anthropic/i],
  ["openai", /codex|openai|gpt/i],
  ["google", /gemini|google/i],
  ["hermes", /hermes/i],
  ["omp", /\bomp\b|oh-my-pi/i],
  ["rlm", /\brlm\b|nano-rlm/i],
  ["pi", /\bpi\b/i],
];

/** Harness family from the provider driver/key/label, or null when it matches no chip. */
export function modelFamily(input: {
  readonly providerDriver?: string | null;
  readonly providerKey?: string | null;
  readonly providerLabel?: string | null;
}): Exclude<ModelFamily, "all"> | null {
  const haystack = [input.providerDriver, input.providerKey, input.providerLabel]
    .filter(Boolean)
    .join(" ");
  for (const [family, pattern] of FAMILY_PATTERNS) {
    if (pattern.test(haystack)) return family;
  }
  return null;
}

export function modelMatchesQuery(
  query: string,
  option: { readonly label: string; readonly subtitle?: string | null },
  providerLabel: string,
): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = `${option.label} ${option.subtitle ?? ""} ${providerLabel}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function favoriteKey(selection: { readonly instanceId: string; readonly model: string }) {
  return `${selection.instanceId}:${selection.model}`;
}

/**
 * Which provider accordions are open. Collapsed by default except the active provider; a search
 * or a single-family chip opens every remaining group so matches are never hidden.
 */
export function isGroupExpanded(input: {
  readonly providerKey: string;
  readonly activeProviderKey: string | null;
  readonly toggled: ReadonlySet<string>;
  readonly searching: boolean;
}): boolean {
  if (input.searching) return true;
  const base = input.providerKey === input.activeProviderKey;
  return input.toggled.has(input.providerKey) ? !base : base;
}
