/**
 * The R32 Director-flagged surfaces that the recapture must render with real, populated content.
 * The first S22+ recapture hand-built deep links for the parameterized routes (GitCommit,
 * ThreadWorkspace, SettingsScheduledTaskEdit) and for Home, which landed on "Route not found".
 * The only valid way to reach a route that needs params is the showcase link, whose params come from
 * `SHOWCASE_ROUTE_REACH`; `recaptureLink` is that rule (same as surface-matrix.py `reach_link`).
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
