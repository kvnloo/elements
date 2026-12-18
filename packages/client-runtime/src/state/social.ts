import { WS_METHODS } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";

/** Fork: collaborator profile lookups and draft-only DM text. Nothing here sends a message. */
export function createSocialEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  return {
    collaboratorProfile: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:social:collaborator-profile",
      tag: WS_METHODS.socialGetCollaboratorProfile,
    }),
    feed: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:social:feed",
      tag: WS_METHODS.socialGetFeed,
    }),
    playbook: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:social:playbook",
      tag: WS_METHODS.socialGetPlaybook,
    }),
    draftDm: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:social:draft-dm",
      tag: WS_METHODS.socialDraftDm,
    }),
  };
}
