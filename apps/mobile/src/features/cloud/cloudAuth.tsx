import { useEffect, useSyncExternalStore, type ReactNode } from "react";

import { deactivateCloudRelayAccount } from "./cloudAccountService";
import { createCloudAuthController, type CloudAuth } from "./cloudAuthController";
import { shouldLoadClerkAtLaunch } from "./cloudSessionHint";
import { resolveCloudPublicConfig } from "./publicConfig";

const cloudConfig = resolveCloudPublicConfig();

export const cloudAuthController = createCloudAuthController({
  publishableKey: cloudConfig.relay.url ? cloudConfig.clerk.publishableKey : null,
  shouldLoadAtLaunch: shouldLoadClerkAtLaunch,
  // Deferred on purpose: Metro evaluates `@clerk/expo` on this `require`, not at app start.
  loadRuntime: () => (require("./clerkRuntime") as typeof import("./clerkRuntime")).clerkRuntime,
  onNoCloudConfig: deactivateCloudRelayAccount,
});

function useSnapshot() {
  return useSyncExternalStore(
    cloudAuthController.subscribe,
    cloudAuthController.getSnapshot,
    cloudAuthController.getSnapshot,
  );
}

/** Drop-in for Clerk's `useAuth` on screens that must not pull `@clerk/expo` into the launch path. */
export function useCloudAuth(): CloudAuth {
  return useSnapshot().auth;
}

export function useCloudUserEmail(): string | null {
  return useSnapshot().email;
}

/** Loads Clerk for the lifetime of this screen's need; a no-op once it is running. */
export function useActivateCloudAuth(): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the Clerk runtime (a process-wide native singleton) while a screen that needs it is mounted
  useEffect(() => {
    cloudAuthController.activate();
  }, []);
}

export function CloudAuthHost(): ReactNode {
  const { clerkLoaded } = useSnapshot();
  const { publishableKey } = cloudAuthController;
  if (!clerkLoaded || publishableKey === null) return null;
  const { ClerkAuthHost } = require("./clerkRuntime") as typeof import("./clerkRuntime");
  return <ClerkAuthHost publishableKey={publishableKey} controller={cloudAuthController} />;
}
