/**
 * Which connected machines offer a Labs (beta) feature. Each Labs section renders nothing when no
 * machine advertises its capability, so without this check Settings > Labs is an empty scroll view
 * (no connected machine yet, still connecting, or an older server). The screen uses
 * `hasAnyLabsFeature` to show an explanation instead of a blank body.
 */
export const LABS_CAPABILITIES = ["peerLinks", "fastWorktreeCheckout", "agentFeedback"] as const;

export type LabsCapability = (typeof LABS_CAPABILITIES)[number];

interface LabsEnvironmentLike {
  readonly connection: { readonly phase: string };
  readonly serverConfig?: {
    readonly environment: { readonly capabilities: Readonly<Record<string, unknown>> };
  } | null;
}

export function environmentOffersLabsCapability(
  environment: LabsEnvironmentLike,
  capability: string,
): boolean {
  return (
    environment.connection.phase === "connected" &&
    environment.serverConfig?.environment.capabilities[capability] === true
  );
}

export function hasAnyLabsFeature(environments: ReadonlyArray<LabsEnvironmentLike>): boolean {
  return environments.some((environment) =>
    LABS_CAPABILITIES.some((capability) =>
      environmentOffersLabsCapability(environment, capability),
    ),
  );
}
