/**
 * `z0_card` envelope inside assistant markdown: a fenced block whose info string is `z0_card`
 * and whose body is one `taku.feed-card/1` JSON object. Everything else stays markdown.
 */

export type Z0CardSegment =
  | { readonly kind: "markdown"; readonly markdown: string; readonly sourceOffset: number }
  | { readonly kind: "z0-card"; readonly raw: unknown; readonly sourceOffset: number };

const FENCE = /^```z0_card[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm;

/** Splits markdown around `z0_card` fences. Invalid JSON in a fence falls back to plain markdown. */
export function splitZ0CardFences(markdown: string): ReadonlyArray<Z0CardSegment> {
  if (!markdown.includes("```z0_card")) return [{ kind: "markdown", markdown, sourceOffset: 0 }];
  const out: Z0CardSegment[] = [];
  let cursor = 0;
  const pushMarkdown = (end: number) => {
    if (end > cursor) {
      out.push({ kind: "markdown", markdown: markdown.slice(cursor, end), sourceOffset: cursor });
    }
  };
  for (const match of markdown.matchAll(FENCE)) {
    let raw: unknown;
    try {
      raw = JSON.parse(match[1] ?? "");
    } catch {
      continue;
    }
    pushMarkdown(match.index);
    out.push({ kind: "z0-card", raw, sourceOffset: match.index });
    cursor = match.index + match[0].length;
  }
  pushMarkdown(markdown.length);
  return out;
}
