import type { GitHubSocialProfile } from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { GraphQLClient, GraphQLGroup } from "effect/graphql";

import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import { normalizeUserSocialProfile } from "./gitHubUserSocialProfile.ts";
import { UserSocialProfile } from "./userSocialProfile.graphql.ts";

const PROFILE_TTL = Duration.minutes(5);
// A failure is retried sooner, so a flaky answer does not hide a profile for five minutes.
const PROFILE_FAILURE_TTL = Duration.seconds(20);

// GitHub logins are alphanumerics and single hyphens, up to 39 characters.
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/u;

const isGitHubLogin = (value: string): boolean => LOGIN_PATTERN.test(value);

/**
 * Reads a user's public profile for the Collaborator Card. Answers `null` for an unknown user,
 * a bot or organization login, and any failure: a card without GitHub details is still useful.
 */
export const makeReadUserSocialProfile = Effect.gen(function* () {
  const client = yield* GraphQLClient.make(
    GraphQLGroup.make(UserSocialProfile).middleware(GitHubGraphQlClient.GitHubGraphQlAuth),
  ).pipe(Effect.provide(GitHubGraphQlClient.layer));

  const profiles = yield* Cache.makeWith(
    (key: string) => {
      const separator = key.indexOf("\n");
      const host = key.slice(0, separator);
      const login = key.slice(separator + 1);
      return client.UserSocialProfile({ login }).pipe(
        GitHubGraphQlClient.call({ host, operation: "readUserSocialProfile", allowReserve: false }),
        Effect.map((result) =>
          result.user === null ? null : normalizeUserSocialProfile(result.user),
        ),
        // A missing user is a stable answer; keep it for the full TTL.
        Effect.catchTags({ GitHubApiNotFoundError: () => Effect.succeed(null) }),
      );
    },
    {
      capacity: 128,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? PROFILE_TTL : PROFILE_FAILURE_TTL),
    },
  );

  return Effect.fn("GitHubDriver.readUserSocialProfile")(
    function* (host: string, login: string) {
      const trimmed = login.trim();
      if (!isGitHubLogin(trimmed)) return null satisfies GitHubSocialProfile | null;
      return yield* Cache.get(profiles, `${host.toLowerCase()}\n${trimmed.toLowerCase()}`);
    },
    Effect.orElseSucceed(() => null),
  );
});
