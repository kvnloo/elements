/** What cloud screens read. Mirrors the slice of Clerk's `useAuth` this app uses. */
export interface CloudAuth {
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean | undefined;
  readonly userId: string | null | undefined;
  readonly getToken: (options?: { readonly template?: string }) => Promise<string | null>;
}

export interface CloudAuthSnapshot {
  readonly clerkLoaded: boolean;
  readonly auth: CloudAuth;
  readonly email: string | null;
}

/** The bridge inside `ClerkProvider` has not reported yet. */
const LOADING: CloudAuthSnapshot = {
  clerkLoaded: true,
  auth: { isLoaded: false, isSignedIn: undefined, userId: undefined, getToken: async () => null },
  email: null,
};

/** No Clerk in the process: a signed-out account, known immediately. */
export const SIGNED_OUT: CloudAuthSnapshot = {
  clerkLoaded: false,
  auth: { isLoaded: true, isSignedIn: false, userId: null, getToken: async () => null },
  email: null,
};

/** The module that statically imports `@clerk/expo`; required only through `loadRuntime`. */
export interface ClerkRuntime {
  readonly attach: (publishableKey: string) => void;
}

export interface CloudAuthControllerDeps {
  /** Build-time constant: null when this build has no cloud config. */
  readonly publishableKey: string | null;
  readonly shouldLoadAtLaunch: () => boolean;
  readonly loadRuntime: () => ClerkRuntime;
  readonly onNoCloudConfig: () => void;
}

/**
 * Owns the one transition from "no Clerk" to "Clerk running". Cold launches with no persisted
 * session never leave `SIGNED_OUT`, so `@clerk/expo` stays unevaluated until something calls
 * `activate` (sign-in screen, or a session that has to restore).
 */
export function createCloudAuthController(deps: CloudAuthControllerDeps) {
  let snapshot: CloudAuthSnapshot = SIGNED_OUT;
  const listeners = new Set<() => void>();
  const set = (next: CloudAuthSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const activate = () => {
    if (deps.publishableKey === null || snapshot.clerkLoaded) return;
    deps.loadRuntime().attach(deps.publishableKey);
    set(LOADING);
  };

  if (deps.publishableKey === null) {
    // Without cloud config no account can ever activate, so drop anything a previous
    // build with cloud enabled left registered.
    deps.onNoCloudConfig();
  } else if (deps.shouldLoadAtLaunch()) {
    activate();
  }

  return {
    publishableKey: deps.publishableKey,
    activate,
    /** Called by the bridge inside `ClerkProvider`. */
    publish: (next: Omit<CloudAuthSnapshot, "clerkLoaded">) => set({ ...next, clerkLoaded: true }),
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type CloudAuthController = ReturnType<typeof createCloudAuthController>;
