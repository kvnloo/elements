import { useMemo, type ReactNode } from "react";

/**
 * Signed-out stand-in for `@clerk/expo`. metro.config.js aliases it only for keyless
 * EXPO_PUBLIC_Z0LIVE=1 builds, where no account can activate, so `@clerk/clerk-js` leaves the bundle.
 */
const SIGNED_OUT_AUTH = {
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  sessionId: null,
  orgId: null,
  getToken: async (): Promise<string | null> => null,
  signOut: async (): Promise<void> => undefined,
} as const;

const SIGNED_OUT_USER = { isLoaded: true, isSignedIn: false, user: null } as const;

export function ClerkProvider(props: { readonly children?: ReactNode }) {
  return props.children ?? null;
}

export function getClerkInstance(_options?: unknown) {
  return { session: null, user: null, loaded: false } as const;
}

export function useAuth(_options?: unknown) {
  return useMemo(() => SIGNED_OUT_AUTH, []);
}

export function useUser() {
  return useMemo(() => SIGNED_OUT_USER, []);
}
