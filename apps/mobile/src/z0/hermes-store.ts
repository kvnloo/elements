import {
  parseGatewayLink,
  createGatewayClient,
  type GatewayLink,
} from "@t3tools/z0-hermes/gateway";
import { EMPTY_SNAPSHOT, refreshSnapshot, type GatewaySnapshot } from "@t3tools/z0-hermes/snapshot";
import { needsRefetch } from "@t3tools/z0-hermes/freshness";
import * as SecureStore from "expo-secure-store";

import { nextFailureCount } from "./hermes/usageFreshness";
import { createStore } from "./store";

const LINK_KEY = "z0.hermes.gateway";
const LOCK_KEY = "z0.hermes.resumeLock";

export interface HermesState {
  readonly link: GatewayLink | null;
  readonly snapshot: GatewaySnapshot;
  readonly refreshing: boolean;
  readonly resumeLock: boolean;
  /** A refresh finished since the link was set, so an empty snapshot means "failed", not "loading". */
  readonly attempted: boolean;
  /** Consecutive finished refreshes whose usage fetch did not advance the stamp. */
  readonly usageFailures: number;
}

export const hermesStore = createStore<HermesState>({
  link: null,
  snapshot: EMPTY_SNAPSHOT,
  refreshing: false,
  resumeLock: false,
  attempted: false,
  usageFailures: 0,
});

const client = (link: GatewayLink) =>
  createGatewayClient(link, (url, init) => fetch(url, init as RequestInit));

/** Loads the persisted link (re-validated, so a tampered store entry cannot point elsewhere). */
export async function loadHermes(): Promise<void> {
  const [raw, lock] = await Promise.all([
    SecureStore.getItemAsync(LINK_KEY),
    SecureStore.getItemAsync(LOCK_KEY),
  ]);
  let link: GatewayLink | null = null;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { origin?: unknown; token?: unknown };
      link =
        typeof parsed.origin === "string" && typeof parsed.token === "string"
          ? parseGatewayLink(`${parsed.origin}/#token=${parsed.token}`)
          : null;
    } catch {
      link = null;
    }
  }
  hermesStore.set((s) => ({ ...s, link, resumeLock: lock === "1" }));
}

/** Returns false when the input is not a valid tailnet gateway link. */
export async function connectHermes(input: string): Promise<boolean> {
  const link = parseGatewayLink(input);
  if (!link) return false;
  await SecureStore.setItemAsync(LINK_KEY, JSON.stringify(link));
  hermesStore.set((s) => ({
    ...s,
    link,
    snapshot: EMPTY_SNAPSHOT,
    attempted: false,
    usageFailures: 0,
  }));
  return true;
}

export async function disconnectHermes(): Promise<void> {
  await SecureStore.deleteItemAsync(LINK_KEY);
  hermesStore.set((s) => ({
    ...s,
    link: null,
    snapshot: EMPTY_SNAPSHOT,
    attempted: false,
    usageFailures: 0,
  }));
}

export async function setResumeLock(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(LOCK_KEY, enabled ? "1" : "0");
  hermesStore.set((s) => ({ ...s, resumeLock: enabled }));
}

/** Refreshes only when a source has used half its 60s freshness budget; `force` skips the check. */
export async function refreshHermes(force = false): Promise<void> {
  const { link, snapshot, refreshing } = hermesStore.get();
  if (!link || refreshing) return;
  const now = Date.now();
  const due =
    force ||
    [snapshot.roster, snapshot.board, snapshot.routines, snapshot.usage].some((s) =>
      needsRefetch(s, now),
    );
  if (!due) return;
  hermesStore.set((s) => ({ ...s, refreshing: true }));
  try {
    const next = await refreshSnapshot(client(link), hermesStore.get().snapshot, now);
    hermesStore.set((s) => ({
      ...s,
      snapshot: next,
      attempted: true,
      usageFailures: nextFailureCount(
        s.usageFailures,
        [next.roster, next.board, next.routines, next.usage],
        now,
      ),
    }));
  } catch {
    // refreshSnapshot settles every source; a throw here is the client itself, so count a failure.
    hermesStore.set((s) => ({ ...s, attempted: true, usageFailures: s.usageFailures + 1 }));
  } finally {
    hermesStore.set((s) => ({ ...s, refreshing: false }));
  }
}

export const hermesClient = (): ReturnType<typeof client> | null => {
  const { link } = hermesStore.get();
  return link ? client(link) : null;
};
