import type {
  CollaboratorProfile,
  CollaboratorProfileInput,
  DraftDmInput,
  DraftDmResult,
  WavelengthFeed,
  WavelengthPlaybook,
} from "@t3tools/contracts";
import { isWavelengthStop, SocialError } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SourceControlBuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import { draftDmLocally, reciprocityWarningFor, safeHttpsUrl } from "./dmDrafting.ts";
import {
  WAVELENGTH_DEFAULT_URL,
  makeWavelengthClient,
  withWavelength,
  type WavelengthClient,
} from "./wavelengthClient.ts";

const GITHUB_HOST = "github.com";

/**
 * Fork-owned social features. Reads GitHub profiles through the source-control driver and,
 * when a local Wavelength service answers, adds its context. It never sends anything.
 */
export class SocialService extends Context.Service<
  SocialService,
  {
    readonly getCollaboratorProfile: (
      input: CollaboratorProfileInput,
    ) => Effect.Effect<CollaboratorProfile, SocialError>;
    readonly getFeed: () => Effect.Effect<WavelengthFeed>;
    readonly getPlaybook: (repo: string) => Effect.Effect<WavelengthPlaybook | null>;
    readonly draftDm: (input: DraftDmInput) => Effect.Effect<DraftDmResult, SocialError>;
  }
>()("t3/social/SocialService") {}

export const makeSocialService = (input: {
  readonly readUserSocialProfile:
    | ((host: string, login: string) => Effect.Effect<CollaboratorProfile["profile"]>)
    | undefined;
  readonly wavelength: WavelengthClient;
  readonly rippleUrl?: string | null;
  readonly hermesMeetingsUrl?: string | null;
}) =>
  SocialService.of({
    getCollaboratorProfile: Effect.fn("SocialService.getCollaboratorProfile")(function* (request) {
      const login = request.login.replace(/^@+/u, "");
      // Both reads are best effort and independent, so a slow one never delays the other.
      const [profile, enrichment] = yield* Effect.all(
        [
          input.readUserSocialProfile === undefined
            ? Effect.succeed(null)
            : input.readUserSocialProfile(GITHUB_HOST, login),
          Effect.promise(() => input.wavelength.who(login)),
        ],
        { concurrency: 2 },
      );
      return withWavelength(
        {
          login: profile?.login ?? login,
          profile,
          socialAccounts: profile?.socialAccounts ?? [],
          ...(input.rippleUrl ? { rippleUrl: input.rippleUrl } : {}),
          ...(input.hermesMeetingsUrl ? { hermesMeetingsUrl: input.hermesMeetingsUrl } : {}),
        },
        enrichment,
      );
    }),
    getFeed: Effect.fn("SocialService.getFeed")(() =>
      Effect.promise(() => input.wavelength.feed()),
    ),
    getPlaybook: Effect.fn("SocialService.getPlaybook")((repo: string) =>
      Effect.promise(() => input.wavelength.playbook(repo)),
    ),
    draftDm: Effect.fn("SocialService.draftDm")(function* (request) {
      const enrichment = yield* Effect.promise(() => input.wavelength.who(request.login));
      const state = enrichment?.reciprocity?.state;
      if (isWavelengthStop(state)) {
        return yield* new SocialError({
          operation: "draftDm",
          detail: enrichment?.reciprocity?.detail ?? "Wavelength has stopped outreach.",
        });
      }
      const remote = yield* Effect.promise(() => input.wavelength.draftDm(request));
      if (remote && "stopped" in remote) {
        return yield* new SocialError({
          operation: "draftDm",
          detail: `Wavelength has stopped outreach (${remote.stopped}).`,
        });
      }
      // Never relabel a link for a different network as the selected destination.
      if (remote === null || remote.platform !== request.platform)
        return draftDmLocally(request, state);
      return {
        ...remote,
        reciprocityWarning: remote.reciprocityWarning ?? reciprocityWarningFor(state),
      };
    }),
  });

const make = Effect.gen(function* () {
  const drivers = yield* SourceControlBuiltInDrivers.SourceControlDrivers;
  const baseUrl = yield* Config.String("WAVELENGTH_API_URL").pipe(
    Config.withDefault(WAVELENGTH_DEFAULT_URL),
    Effect.mapError(
      (cause) =>
        new SocialError({ operation: "config", detail: "Invalid WAVELENGTH_API_URL.", cause }),
    ),
  );
  const rippleUrl = yield* Config.String("WAVELENGTH_RIPPLE_URL").pipe(Config.withDefault(""));
  const meetingsUrl = yield* Config.String("WAVELENGTH_HERMES_MEETINGS_URL").pipe(
    Config.withDefault(""),
  );
  return makeSocialService({
    rippleUrl: safeHttpsUrl(rippleUrl),
    hermesMeetingsUrl: safeHttpsUrl(meetingsUrl),
    readUserSocialProfile: drivers.find(({ driver }) => driver.kind === "github")?.instance
      .readUserSocialProfile,
    wavelength: makeWavelengthClient({ baseUrl }),
  });
});

export const layer = Layer.effect(SocialService, make);
