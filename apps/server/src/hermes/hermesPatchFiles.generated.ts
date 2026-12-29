/**
 * Port note (NateWeav/t3code-hermes, MIT): upstream ships a ~3 MB generated bundle of Hermes
 * checkout patches here. This fork lands the provider first and ships no patches yet; the
 * Hermes patch panel follow-up regenerates this from `infra/hermes/`.
 */
export const HERMES_PATCH_FILES: ReadonlyArray<{
  readonly id: string;
  readonly title: string;
  readonly neededFor: string;
  readonly retired?: boolean;
  readonly versions: ReadonlyArray<{
    readonly hermesCommit: string;
    readonly hermesCommitDate: string;
    readonly content: string;
  }>;
}> = [];
