import * as SecureStore from "expo-secure-store";

/**
 * Whether this install may hold a Clerk session, readable before `@clerk/expo` loads.
 *
 * `signed-in` / `signed-out` is our own last-known state, written whenever Clerk reports a
 * loaded account. Absent means a build that never wrote it (an upgrade): fall back to whether
 * Clerk's own client token exists, so an existing session still restores on first launch.
 */
export type CloudSessionHint = "signed-in" | "signed-out";

const HINT_KEY = "z0.cloud.session-hint";
/** Clerk's token-cache key for the client JWT (`CLERK_CLIENT_JWT_KEY` in `@clerk/expo`). */
const CLERK_CLIENT_JWT_KEY = "__clerk_client_jwt";

export function shouldLoadClerkAtLaunch(): boolean {
  try {
    const hint = SecureStore.getItem(HINT_KEY);
    if (hint === "signed-in") return true;
    if (hint === "signed-out") return false;
    return SecureStore.getItem(CLERK_CLIENT_JWT_KEY) !== null;
  } catch {
    // Unreadable store: restoring a session is worth more than the saved memory.
    return true;
  }
}

export function writeCloudSessionHint(hint: CloudSessionHint): void {
  try {
    SecureStore.setItem(HINT_KEY, hint);
  } catch {
    // Best effort: a missing hint only means Clerk loads at the next launch.
  }
}
