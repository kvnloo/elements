import type { SourceControlProviderDiscoveryItem } from "@t3tools/contracts";

/**
 * Only providers the server actually has get a switch or a page; unavailable ones render dimmed
 * and inert so they never look live (R32 audit P0-3 / P1-8).
 */
export const sourceControlProviderInteractive = (
  item: Pick<SourceControlProviderDiscoveryItem, "status">,
) => item.status === "available";
