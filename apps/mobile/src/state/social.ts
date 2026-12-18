import { createSocialEnvironmentAtoms } from "@t3tools/client-runtime/state/social";

import { connectionAtomRuntime } from "../connection/runtime";

export const socialEnvironment = createSocialEnvironmentAtoms(connectionAtomRuntime);
