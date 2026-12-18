/**
 * Keeps per-frame Home scroll work off the JS thread: reachability only reads the offset near the
 * top (pull arming and collapse), and the saved scroll offset is written when the scroll rests.
 */

/** Past this offset (dp from the top of the content) the reach header has nothing left to read. */
export const REACH_SCROLL_BAND_DP = 64;

/**
 * Returns true while the offset is inside the band, plus the one event that leaves it so the
 * consumer sees the final far offset (collapse, and a stale-at-top reading never survives).
 * Starts "near" so the first event after a restored scroll position is always forwarded.
 */
export function createReachScrollGate(bandDp: number = REACH_SCROLL_BAND_DP) {
  let near = true;
  return (offsetY: number): boolean => {
    if (offsetY <= bandDp) {
      near = true;
      return true;
    }
    if (!near) return false;
    near = false;
    return true;
  };
}

/** Holds the latest offset between scroll events; `flush` hands it over once per rest. */
export function createScrollOffsetBuffer() {
  let latest: number | undefined;
  return {
    set(offset: number) {
      latest = offset;
    },
    flush(record: (offset: number) => void) {
      if (latest === undefined) return;
      const offset = latest;
      latest = undefined;
      record(offset);
    },
  };
}
