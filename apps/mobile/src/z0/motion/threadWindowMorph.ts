import { createContext } from "react";

import { distanceDuration } from "../nav/pagerMotion";

/** Screen coordinates of the row or composer dock that launched a thread window. */
export interface WindowOrigin {
  readonly y: number;
  readonly height: number;
}

export const MORPH_SCALE_FROM = 0.94;
export const MORPH_FALLBACK_SCALE_FROM = 0.96;
export const MORPH_FADE_MS = 120;
export const MORPH_SETTLE_MS = 180;
const ORIGIN_MAX_AGE_MS = 750;

function clamp(value: number, min: number, max: number): number {
  "worklet";
  return Math.max(min, Math.min(max, value));
}

/** Start transform for the open morph; the thread screen lays out at its final size on frame 1. */
export function morphFrom(
  origin: WindowOrigin | undefined,
  windowHeight: number,
): { readonly translateY: number; readonly scale: number } {
  if (!origin || !(windowHeight > 0)) {
    return { translateY: 0, scale: MORPH_FALLBACK_SCALE_FROM };
  }
  const delta = origin.y + origin.height / 2 - windowHeight / 2;
  return {
    translateY: clamp(delta, -windowHeight / 2, windowHeight / 2),
    scale: MORPH_SCALE_FROM,
  };
}

/** One frame of the UI-thread open/close morph. Reduced motion keeps the opacity crossfade only. */
export function morphFrame(
  progress: number,
  from: { readonly translateY: number; readonly scale: number },
  reduced: boolean,
) {
  "worklet";
  const p = clamp(progress, 0, 1);
  if (reduced) {
    return { opacity: p, transform: [{ translateY: 0 }, { scale: 1 }] };
  }
  return {
    opacity: p,
    transform: [
      { translateY: from.translateY * (1 - p) },
      { scale: from.scale + (1 - from.scale) * p },
    ],
  };
}

/** Near-center rows open in 120ms; far rows or bottom composer docks take up to 180ms. */
export function morphDuration(travel: number, windowHeight: number): number {
  "worklet";
  return distanceDuration(travel, MORPH_FADE_MS, MORPH_SETTLE_MS, windowHeight / 2);
}

/** Extract window Y origin from a Pressable event using the row height fallback. */
export function rowPressOrigin(
  position: { readonly pageY?: number; readonly locationY?: number } | undefined,
  fallbackHeight = 76,
): WindowOrigin | undefined {
  if (!position || typeof position.pageY !== "number" || typeof position.locationY !== "number") {
    return undefined;
  }
  const y = position.pageY - position.locationY;
  if (!Number.isFinite(y) || y < 0 || !(fallbackHeight > 0)) return undefined;
  return { y, height: fallbackHeight };
}

let pendingOrigin: { readonly origin: WindowOrigin; readonly recordedAt: number } | null = null;

/** Synchronous handoff from a tapped list row or attached composer right before navigation. */
export function recordThreadMorphOrigin(origin: WindowOrigin | undefined, now = Date.now()): void {
  pendingOrigin = origin ? { origin, recordedAt: now } : null;
}

/** Consume the pending origin on Thread mount if fresh, else fall back to center morph. */
export function consumeThreadMorphOrigin(now = Date.now()): WindowOrigin | undefined {
  const current = pendingOrigin;
  pendingOrigin = null;
  if (!current || now - current.recordedAt > ORIGIN_MAX_AGE_MS) return undefined;
  return current.origin;
}

/** Test seam. */
export function resetThreadMorphOrigin(): void {
  pendingOrigin = null;
}

/** Close handler provided by ThreadScreenHost so Back runs the reverse morph before popping. */
export const ThreadWindowCloseContext = createContext<((done: () => void) => void) | null>(null);
