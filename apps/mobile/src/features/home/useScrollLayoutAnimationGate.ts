import { useEffect, useState } from "react";

/** Idle time after the last scroll end before row layout animation comes back. */
export const SCROLL_LAYOUT_IDLE_MS = 150;
/** Some platforms drop onMomentumScrollEnd (overscroll, list updates): no scroll event for this long means idle. */
export const SCROLL_LAYOUT_STALE_MS = 400;

export interface ScrollLayoutAnimationGateDeps {
  /** Called only on isScrolling edges (false->true, true->false), never per scroll frame. */
  readonly onChange: (isScrolling: boolean) => void;
  readonly idleMs?: number;
  readonly now?: () => number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/**
 * Edge-only scroll tracker. While a list scrolls, `itemLayoutAnimation` is dropped so LegendList can
 * reuse containers (the animated position component blocks reuse); the animation returns 150 ms after
 * the scroll ends, so dismiss/collapse at rest still animates. State is held in the closure and only
 * the edges reach React, so a fling causes two renders, not one per frame.
 */
export function createScrollLayoutAnimationGate(deps: ScrollLayoutAnimationGateDeps) {
  const idleMs = deps.idleMs ?? SCROLL_LAYOUT_IDLE_MS;
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as never));
  let scrolling = false;
  let handle: unknown;
  let pending = false;
  let lastEventAt = 0;

  const clearPending = () => {
    if (pending) clearTimer(handle);
    pending = false;
    handle = undefined;
  };
  const goIdle = () => {
    pending = false;
    handle = undefined;
    scrolling = false;
    deps.onChange(false);
  };
  // Stuck-true guard: after a begin with no end, wait until scroll events have been quiet for STALE_MS.
  const checkStale = () => {
    const remaining = lastEventAt + SCROLL_LAYOUT_STALE_MS - now();
    if (remaining > 0) handle = setTimer(checkStale, remaining);
    else goIdle();
  };

  return {
    /** onScroll: stamps the clock only (no timer, no state); feeds the dropped-end guard. */
    touch() {
      lastEventAt = now();
    },
    /** onScrollBeginDrag / onMomentumScrollBegin: cancels a pending idle timer, flips on the first edge. */
    begin() {
      clearPending();
      lastEventAt = now();
      if (!scrolling) {
        scrolling = true;
        deps.onChange(true);
      }
      pending = true;
      handle = setTimer(checkStale, SCROLL_LAYOUT_STALE_MS);
    },
    /** onScrollEndDrag / onMomentumScrollEnd: re-arms the idle timer; a later `begin` cancels it. */
    end() {
      if (!scrolling) return;
      clearPending();
      pending = true;
      handle = setTimer(goIdle, idleMs);
    },
    /** Unmount: drops the timer without notifying. */
    cancel() {
      clearPending();
    },
    isScrolling: () => scrolling,
  };
}

interface ScrollHandlers {
  readonly onScroll?: (...args: never[]) => void;
  readonly onScrollBeginDrag: (...args: never[]) => void;
  readonly onScrollEndDrag: (...args: never[]) => void;
  readonly onMomentumScrollBegin: (...args: never[]) => void;
  readonly onMomentumScrollEnd: (...args: never[]) => void;
}

/**
 * Wraps a list's existing scroll handlers with the gate. Returns `isScrolling` plus handlers that
 * call the originals first, so the swipe gate keeps its behavior untouched.
 */
export function useScrollLayoutAnimationGate<H extends ScrollHandlers>(inner: H) {
  const [isScrolling, setIsScrolling] = useState(false);
  const [gate] = useState(() => createScrollLayoutAnimationGate({ onChange: setIsScrolling }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pending idle timer on unmount
  useEffect(() => () => gate.cancel(), [gate]);

  const handlers: H = {
    ...inner,
    onScroll: (...args: Parameters<NonNullable<H["onScroll"]>>) => {
      inner.onScroll?.(...args);
      gate.touch();
    },
    onScrollBeginDrag: (...args: Parameters<H["onScrollBeginDrag"]>) => {
      inner.onScrollBeginDrag(...args);
      gate.begin();
    },
    onMomentumScrollBegin: (...args: Parameters<H["onMomentumScrollBegin"]>) => {
      inner.onMomentumScrollBegin(...args);
      gate.begin();
    },
    onScrollEndDrag: (...args: Parameters<H["onScrollEndDrag"]>) => {
      inner.onScrollEndDrag(...args);
      gate.end();
    },
    onMomentumScrollEnd: (...args: Parameters<H["onMomentumScrollEnd"]>) => {
      inner.onMomentumScrollEnd(...args);
      gate.end();
    },
  };
  return { isScrolling, handlers };
}
