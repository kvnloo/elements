import { createContext, use } from "react";

import { rowSwipeMode, type RowSwipeMode } from "./cardSwipeDirection";
import { useScreenReaderEnabled } from "./ThreadCardSwipe";

/**
 * Which pager page a thread row sits on. Page 0 lets the card claim rightward pans (the pager
 * fails them there); later pages give rightward pans to the pager, so rows fall back to the menu.
 * Hosts outside the pager (the sidebar, settings previews) mount it with `onFirstPage: true`.
 */
export const Z0SwipePageContext = createContext<{ readonly onFirstPage: boolean } | null>(null);

export function useRowSwipeMode(): RowSwipeMode {
  const page = use(Z0SwipePageContext);
  const screenReader = useScreenReaderEnabled();
  return rowSwipeMode({ page, screenReader });
}
