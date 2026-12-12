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

/**
 * Routes whose raw deep link lands on the project picker (no draft to read), so the capture would
 * show "Choose project". They open via the showcase link, which seeds a draft with the fixture
 * project (`SHOWCASE_DRAFT_ROUTES`).
 */
export const DRAFT_FLOW_RECAPTURE_ROUTES = ["NewTaskBranch", "NewTaskThreadSettings"] as const;

/** The URL the matrix/recapture must open for `route:<name>`, or null when it has no valid link. */
export function recaptureLink(
  surfaces: ReadonlyArray<SurfaceEntry>,
  routeName: string,
): string | null {
  const surface = surfaces.find((entry) => entry.id === `route:${routeName}`);
  const reach = surface?.reach;
  if (!reach) return null;
  const draftFlow = (DRAFT_FLOW_RECAPTURE_ROUTES as ReadonlyArray<string>).includes(routeName);
  if (reach.deepLink && !reach.needsParams && !(draftFlow && reach.showcaseLink)) {
    return reach.deepLink;
  }
  return reach.showcaseLink ?? null;
}

/** Routes that are also captured scrolled to their end (P1-3: bottom-inset proof), as `<Route>_bottom`. */
export const R37_BOTTOM_CAPTURE_ROUTES = ["SettingsLabs"] as const;

/** The Director's artifact names for a recapture: every route, plus `<Route>_bottom` per bottom route. */
export function recaptureArtifactNames(
  themes: ReadonlyArray<string> = ["dark", "light"],
): string[] {
  const names: string[] = [];
  for (const route of R32_RECAPTURE_ROUTES) {
    for (const theme of themes) names.push(`${route}_${theme}`);
    if ((R37_BOTTOM_CAPTURE_ROUTES as ReadonlyArray<string>).includes(route)) {
      for (const theme of themes) names.push(`${route}_bottom_${theme}`);
    }
  }
  return names;
}

/** `--only` / `--bottom-of` regexes for surface-matrix.py that cover exactly the recapture routes. */
export function recaptureMatrixArgs(): { only: string; bottomOf: string } {
  const alt = (names: ReadonlyArray<string>) => `^route:(${names.join("|")})$`;
  return { only: alt(R32_RECAPTURE_ROUTES), bottomOf: alt(R37_BOTTOM_CAPTURE_ROUTES) };
}
