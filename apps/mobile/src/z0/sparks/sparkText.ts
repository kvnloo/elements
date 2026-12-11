/**
 * Converts Spark titles/snippets that may contain markdown or raw code into
 * clean single-paragraph plain prose for card display (R32 audit P0-2).
 */
export function sanitizeSparkText(input: string | null | undefined): string {
  if (!input) return "";
  let text = input.replace(/\r\n?/g, "\n");
  // Fenced code blocks (incl. unterminated) are code, not prose: drop them.
  text = text.replace(/```[\s\S]*?(```|$)/g, " ");
  // Raw JSX / HTML tags, including ones cut off by upstream truncation.
  // Closed tags (attributes may span lines or contain `=>`), then a tag cut off at the very end.
  // A bare `i<n` or `a < b` in prose is not a tag and is left alone.
  text = text.replace(
    /(?:<\/|(?<!\w)<)[A-Za-z][\w.:-]*(?:\s(?:[^<>]|(?<==)>){0,400}?)?\/?(?<!=)>/g,
    " ",
  );
  text = text.replace(
    /(?<!\w)<\/?(?:[A-Z][\w.]*|[A-Za-z][\w.:-]*\s+\w+=[^<>]{0,400}|[A-Za-z][\w.:-]*\s+\w+)$/,
    " ",
  );
  // Images and links keep their label only.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Line-leading markers: horizontal rules, headings, quotes, bullets, numbering.
  text = text.replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, "");
  text = text.replace(/^[ \t]*(#{1,6}[ \t]+|>+[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, "");
  // Inline emphasis and code.
  text = text.replace(/(\*\*|__)(?=\S)(.+?)\1/g, "$2");
  text = text.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?=[^\w*]|$)/g, "$1$2");
  text = text.replace(/~~(.+?)~~/g, "$1");
  text = text.replace(/`+([^`]*)`+/g, "$1");
  text = text.replace(/`+/g, "");
  return text.replace(/\s+/g, " ").trim();
}
