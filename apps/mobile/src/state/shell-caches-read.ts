import {
  enabledEnvironmentIds,
  type EnvironmentCatalogState,
} from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts";

/**
 * True once the catalog is loaded and every enabled environment has read its cached shell.
 * A catalog with no enabled environment has nothing to read, so it is read as soon as it
 * loads. That keeps the launch splash from waiting out its limit on an empty Home.
 */
export function allShellCachesRead(
  catalog: EnvironmentCatalogState,
  cacheRead: (environmentId: EnvironmentId) => boolean,
): boolean {
  if (!catalog.isReady) return false;
  // Reads every environment, so each one loads its cache now and not after the one before it.
  let allRead = true;
  for (const environmentId of enabledEnvironmentIds(catalog)) {
    if (!cacheRead(environmentId)) allRead = false;
  }
  return allRead;
}
