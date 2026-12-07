import { useEffect, useRef } from "react";

import { registerCastHandler } from "../attention/attentionActions";
import { loadPairing, type Z0Pairing } from "../pairing";
import { createSurfaceSync, type FocusTarget, type SurfaceSync } from "../surface-sync";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface BoundSurfaceSync {
  readonly sync: SurfaceSync;
  readonly dispose: () => void;
}

/**
 * Connect z0live's `/v1/surface/cast` client into `Z0AttentionCard`'s swipe-up cast slot.
 * Kept free of React Native imports so unit tests run directly in Node.
 */
export function bindSurfaceSyncCast(pairing: Z0Pairing, fetchImpl?: FetchLike): BoundSurfaceSync {
  const sync = createSurfaceSync(pairing, fetchImpl ? { fetcher: fetchImpl } : {});
  const unregisterCast = registerCastHandler(async (target) => {
    try {
      await sync.castToRipple(target);
      return true;
    } catch {
      return false;
    }
  });
  return {
    sync,
    dispose: () => {
      unregisterCast();
      sync.dispose();
    },
  };
}

/**
 * Bind `castToRipple` while a thread view is mounted and publish thread focus to z0live
 * (`Follow Me`) whenever the focused thread or PR changes.
 */
export function useZ0ThreadSurfaceSync(target: FocusTarget | null): void {
  const syncRef = useRef<SurfaceSync | null>(null);
  const latestTargetRef = useRef<FocusTarget | null>(null);

  const threadId = target?.thread_id;
  const prUrl = target?.pr_url;
  const repo = target?.repo;
  const title = target?.title;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the external z0live surface-sync bridge on mount.
  useEffect(() => {
    let active = true;
    let bound: BoundSurfaceSync | null = null;
    void loadPairing()
      .then((pairing) => {
        if (!active || !pairing) return;
        bound = bindSurfaceSyncCast(pairing);
        syncRef.current = bound.sync;
        if (latestTargetRef.current) {
          bound.sync.publishFocus(latestTargetRef.current);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      syncRef.current = null;
      bound?.dispose();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes active thread focus to the external z0live surface-sync client.
  useEffect(() => {
    const next: FocusTarget | null = threadId
      ? {
          thread_id: threadId,
          ...(prUrl ? { pr_url: prUrl } : {}),
          ...(repo ? { repo } : {}),
          ...(title ? { title } : {}),
        }
      : null;
    latestTargetRef.current = next;
    if (next) syncRef.current?.publishFocus(next);
  }, [threadId, prUrl, repo, title]);
}
