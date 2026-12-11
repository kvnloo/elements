/**
 * R32 recapture surfaces. Routes that need params must be opened via the showcase link
 * (params come from `SHOWCASE_ROUTE_REACH`); raw deep links render "Route not found".
 */
export const R32_RECAPTURE_ROUTES = [
  "Home",
  "SettingsLabs",
  "SettingsEnvironmentSourceControl",
  "GitCommit",
  "ThreadWorkspace",
  "ConnectionsNew",
  "SettingsScheduledTaskEdit",
  "NewTaskBranch",
  "NewTaskThreadSettings",
] as const;

export interface SurfaceReach {
  readonly deepLink?: string;
  readonly showcaseLink?: string;
  readonly needsParams?: boolean;
}

export interface SurfaceEntry {
  readonly id: string;
  readonly kind: string;
  readonly reach?: SurfaceReach;
}

/** The URL the matrix/recapture must open for `route:<name>`, or null when it has no valid link. */
export function recaptureLink(
  surfaces: ReadonlyArray<SurfaceEntry>,
  routeName: string,
): string | null {
  const surface = surfaces.find((entry) => entry.id === `route:${routeName}`);
  const reach = surface?.reach;
  if (!reach) return null;
  if (reach.deepLink && !reach.needsParams) return reach.deepLink;
  return reach.showcaseLink ?? null;
}
