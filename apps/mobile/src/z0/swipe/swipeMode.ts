import { createContext, use } from "react";

import { Z0LIVE_ENABLED } from "../flag";
import { useScreenReaderEnabled } from "./ThreadCardSwipe";

/** What the home pager shows the rows under it; null outside the z0 workspace shell. */
export const Z0SwipePageContext = createContext<{ readonly onFirstPage: boolean } | null>(null);

/**
 * legacy: the side-action swipe (Z0LIVE off, or a list outside the pager).
 * detents: the two-detent card swipe, page 0 only.
 * menu-only: later pages and screen readers, which reach every action by long-press.
 */
export type RowSwipeMode = "legacy" | "detents" | "menu-only";

export function useRowSwipeMode(): RowSwipeMode {
  const page = use(Z0SwipePageContext);
  const screenReader = useScreenReaderEnabled();
  if (!Z0LIVE_ENABLED || page === null) return "legacy";
  return page.onFirstPage && !screenReader ? "detents" : "menu-only";
}
