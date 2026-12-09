import { ClerkProvider, getClerkInstance, useAuth, useUser } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { useEffect, type ReactNode } from "react";

import { cloudAccountService } from "./cloudAccountService";
import type { CloudAuthController, ClerkRuntime } from "./cloudAuthController";
import { writeCloudSessionHint } from "./cloudSessionHint";

/**
 * The only module outside the auth screens that imports `@clerk/expo`. Metro evaluates it on the
 * first `require`, which `cloudAuth.tsx` defers until a session must restore or the user signs in.
 */
let attached = false;

export const clerkRuntime: ClerkRuntime = {
  attach: (publishableKey) => {
    if (attached) return;
    attached = true;
    // The same native singleton ClerkProvider renders with, so the service
    // observes it for the app's lifetime without a React subscription.
    const clerk = getClerkInstance({ publishableKey });
    cloudAccountService.attach(clerk);
    clerk.addListener(({ user }) => {
      // Before Clerk loads, `user` is null for everyone; only a loaded answer is a hint.
      if (clerk.loaded) writeCloudSessionHint(user ? "signed-in" : "signed-out");
    });
  },
};

/** Mounts beside the app, not around it, so activating Clerk later never remounts the tree. */
export function ClerkAuthHost(props: {
  readonly publishableKey: string;
  readonly controller: CloudAuthController;
}) {
  return (
    <ClerkProvider publishableKey={props.publishableKey} tokenCache={tokenCache}>
      <ClerkAuthBridge controller={props.controller} />
    </ClerkProvider>
  );
}

function ClerkAuthBridge(props: { readonly controller: CloudAuthController }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const { publish } = props.controller;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes Clerk's hook state to the app-wide store the cloud screens read
  useEffect(() => {
    publish({ auth: { isLoaded, isSignedIn, userId, getToken }, email });
  }, [publish, isLoaded, isSignedIn, userId, getToken, email]);
  return null;
}

/** Native sign-in / profile views read Clerk context, so the auth screen mounts them in a scope. */
export function ClerkScope(props: {
  readonly publishableKey: string;
  readonly children: ReactNode;
}) {
  return (
    <ClerkProvider publishableKey={props.publishableKey} tokenCache={tokenCache}>
      {props.children}
    </ClerkProvider>
  );
}
