import { Z0_ACTIONS, Z0_ACTION_IDS, type Z0ActionId } from "./z0Action";

export interface Z0TextAction {
  readonly id: Z0ActionId;
  readonly raw: Record<string, unknown>;
}

export interface ParseZ0ActionTextOptions {
  /** Only match explicit `/slash` commands (used inside Threads so natural prompts never hijack). */
  readonly slashOnly?: boolean;
}

/**
 * Text surface: `/theme ocean`, `/scheme dark`, `/glass blurry`, `/blur 60`, `/filter hermes`,
 * `/driving`, or a whole short phrase such as "dark mode". Anything else returns null and stays
 * an ordinary prompt.
 */
export function parseZ0ActionText(
  input: string,
  options?: ParseZ0ActionTextOptions,
): Z0TextAction | null {
  const text = input.trim().replace(/[.!?]+$/u, "");
  if (text === "") return null;
  if (text.startsWith("/")) {
    const body = text.slice(1);
    const space = body.search(/\s/u);
    const word = space < 0 ? body : body.slice(0, space);
    const arg = space < 0 ? "" : body.slice(space).trim();
    for (const id of Z0_ACTION_IDS) {
      const spec = Z0_ACTIONS[id];
      if (!spec.slash.includes(word.toLowerCase())) continue;
      return { id, raw: spec.slashArg && arg !== "" ? { [spec.slashArg]: arg } : {} };
    }
    return null;
  }
  if (options?.slashOnly) return null;
  const phrase = text.toLowerCase();
  if (phrase.split(/\s+/u).length > 8) return null;
  for (const id of Z0_ACTION_IDS) {
    for (const { pattern, args } of Z0_ACTIONS[id].natural) {
      const match = pattern.exec(phrase);
      if (match) return { id, raw: args(match) };
    }
  }
  return null;
}
