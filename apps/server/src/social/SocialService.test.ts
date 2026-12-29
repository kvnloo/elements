import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { SourceControlDrivers } from "../sourceControl/builtInDrivers.ts";
import { layer, SocialService, makeSocialService } from "./SocialService.ts";
import { makeWavelengthClient, type WavelengthClient } from "./wavelengthClient.ts";

const offline: WavelengthClient = {
  feed: async () => ({ owed: null, pulse: null, radar: null }),
  playbook: async () => null,
  who: async () => null,
  draftDm: async () => null,
};

describe("SocialService", () => {
  it.effect("builds the configured service without a GitHub driver", () =>
    SocialService.pipe(
      Effect.map((service) => expect(service.draftDm).toBeTypeOf("function")),
      Effect.provide(layer),
      Effect.provideService(SourceControlDrivers, []),
    ),
  );

  it.effect("returns an unenriched profile when GitHub and Wavelength are unavailable", () =>
    Effect.gen(function* () {
      const service = makeSocialService({ readUserSocialProfile: undefined, wavelength: offline });
      const result = yield* service.getCollaboratorProfile({ login: "@octo" });
      expect(result.login).toBe("octo");
      expect(result.profile).toBeNull();
      expect(result.socialAccounts).toEqual([]);
      expect(result.wavelengthConnected).toBe(false);
    }),
  );

  it.effect("drafts locally when Wavelength is offline and never needs a send path", () =>
    Effect.gen(function* () {
      const service = makeSocialService({ readUserSocialProfile: undefined, wavelength: offline });
      const result = yield* service.draftDm({
        login: "octo",
        platform: "github",
        repo: "acme/widgets",
        prNumber: 7,
        prTitle: "Fix widgets",
      });
      expect(result.platform).toBe("github");
      expect(result.draft).toContain("octo");
      expect(result.draft).not.toContain("—");
    }),
  );

  it.effect("does not request or fall back to a draft for stopped contacts", () =>
    Effect.gen(function* () {
      for (const state of ["HARD_STOP", "PROJECT_PAUSED", "DO_NOT_CONTACT"]) {
        let calls = 0;
        const service = makeSocialService({
          readUserSocialProfile: undefined,
          wavelength: {
            ...offline,
            who: async () => ({ socialAccounts: [], reciprocity: { state } }),
            draftDm: async () => {
              calls++;
              return null;
            },
          },
        });
        const error = yield* Effect.flip(service.draftDm({ login: "octo", platform: "github" }));
        expect(error._tag).toBe("SocialError");
        expect(calls).toBe(0);
      }
    }),
  );

  it.effect("never falls back locally if Wavelength stops outreach at draft time", () =>
    Effect.gen(function* () {
      for (const status of [200, 403, 409]) {
        const service = makeSocialService({
          readUserSocialProfile: undefined,
          wavelength: makeWavelengthClient({
            fetch: async (_, init) =>
              init?.method === "POST"
                ? Response.json({ status: "PROJECT_PAUSED" }, { status })
                : Response.json({ found: true }),
          }),
        });
        const error = yield* Effect.flip(service.draftDm({ login: "octo", platform: "github" }));
        expect(error.detail).toContain("PROJECT_PAUSED");
      }
    }),
  );

  it.effect("keeps the chosen platform and adds a cooldown warning to a Wavelength draft", () =>
    Effect.gen(function* () {
      const service = makeSocialService({
        readUserSocialProfile: undefined,
        wavelength: {
          ...offline,
          who: async () => ({ socialAccounts: [], reciprocity: { state: "COOLDOWN_30D" } }),
          draftDm: async () => ({
            platform: "x",
            recipient: "octo",
            draft: "hi",
            deepLink: "https://x.com/octo",
            beeperUri: null,
            reciprocityWarning: null,
          }),
        },
      });
      const result = yield* service.draftDm({ login: "octo", platform: "linkedin" });
      expect(result.platform).toBe("linkedin");
      expect(result.deepLink).not.toBe("https://x.com/octo");
      expect(result.reciprocityWarning).not.toBeNull();
    }),
  );
});
