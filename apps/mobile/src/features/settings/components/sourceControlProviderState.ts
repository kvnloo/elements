import type { SourceControlProviderDiscoveryItem } from "@t3tools/contracts";

/**
 * Only providers the server actually has get a switch or a page; unavailable ones render dimmed
 * and inert so they never look live (R32 audit P0-3 / P1-8).
 */
export const sourceControlProviderInteractive = (
  item: Pick<SourceControlProviderDiscoveryItem, "status">,
) => item.status === "available";

/**
 * Install hints arrive as markdown-ish English with `inline code`; the row renders plain text, so
 * the backticks leaked (R36 P1-NEW-1). Drop the fences and keep the command text.
 */
export const plainInstallHint = (hint: string) => keepPipesTogether(hint.replaceAll("`", ""));

const NBSP = "\u00a0";

/**
 * Glue a shell pipe to its neighbours so a wrapped hint never splits `install.sh | sh` across two
 * lines (R37 P2); the line can still break before the whole `install.sh | sh` unit.
 */
export const keepPipesTogether = (hint: string) =>
  hint.replace(/\s+\|\s+(?=\S)/g, `${NBSP}|${NBSP}`);

/**
 * CLI `--version` output (`gh version 2.105.0 (2026-01-01)`) ellipsizes in the one-line provider
 * detail; keep the tool name and number (`gh 2.105.0`, R37 P2).
 */
export function shortProviderVersion(version: string | null): string | null {
  if (version === null) return null;
  const trimmed = version.trim();
  const named = /^(\S+)\s+version\s+v?(\S+)/i.exec(trimmed);
  if (named) return `${named[1]} ${named[2]}`;
  return trimmed.replace(/\s*\([^)]*\)\s*$/, "") || null;
}
