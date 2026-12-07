/**
 * One-line preview under a thread title: the latest visible message flattened to plain text,
 * falling back to the branch name. Null when there is nothing worth showing.
 */
export function threadRowDescription(input: {
  readonly latestMessageText: string | null;
  readonly branch: string | null;
}): string | null {
  const flattened = (input.latestMessageText ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flattened.length > 0) return flattened.slice(0, 200);
  const branch = input.branch?.trim();
  return branch ? branch : null;
}
