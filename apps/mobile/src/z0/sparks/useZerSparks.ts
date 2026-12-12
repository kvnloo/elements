import { useCallback, useEffect, useRef, useState } from "react";

import { loadPairing, type Z0Pairing } from "../pairing";
import { loadSparksFeed } from "./showcaseSparks";
import {
  postSparkInteraction,
  UNCONNECTED_FEED,
  type ZerSparkInteraction,
  type ZerSparksFeed,
} from "./zerSparks";

export interface ZerSparksHandle {
  readonly feed: ZerSparksFeed;
  /** False until the first fetch settles, so the canvas stays calm instead of flashing a nudge. */
  readonly settled: boolean;
  readonly refresh: () => void;
  readonly report: (interaction: ZerSparkInteraction) => void;
}

/** Fetch on open and after a dismiss; nothing is cached across launches (contract rule). */
export function useZerSparks(enabled: boolean): ZerSparksHandle {
  const [feed, setFeed] = useState<ZerSparksFeed>(UNCONNECTED_FEED);
  const [settled, setSettled] = useState(false);
  const pairingRef = useRef<Z0Pairing | null>(null);
  const generation = useRef(0);

  const refresh = useCallback(() => {
    if (!enabled) return;
    const mine = ++generation.current;
    void (async () => {
      const pairing = await loadPairing().catch(() => null);
      pairingRef.current = pairing;
      const next = await loadSparksFeed(pairing);
      if (mine !== generation.current) return;
      setFeed(next);
      setSettled(true);
    })();
  }, [enabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the external Zer0 feed once on open
  useEffect(() => {
    refresh();
    return () => {
      generation.current += 1;
    };
  }, [refresh]);

  const report = useCallback((interaction: ZerSparkInteraction) => {
    void postSparkInteraction(pairingRef.current, interaction);
  }, []);

  return { feed, settled, refresh, report };
}
