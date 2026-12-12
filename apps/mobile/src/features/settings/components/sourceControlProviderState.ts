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
export const plainInstallHint = (hint: string) => hint.replaceAll("`", "");
