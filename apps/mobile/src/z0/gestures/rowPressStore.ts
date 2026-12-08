import { resolveRadialSector } from "@t3tools/z0-gestures/radial-wheel";
import { WHEEL_ENGAGE_PX } from "@t3tools/z0-gestures/press-ring";

import { createStore } from "../store";
import type { AppSymbolName } from "../../components/ui/AppSymbol";

export interface RowWheelAction {
  readonly id: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onSelect: () => void;
}

/**
 * idle: nothing. arming: finger down, ring grows. fired: hold/force fired, ring pulses.
 * wheel: finger still down, wheel open. sticky: finger lifted without a pick, items tappable.
 */
export type RowPressPhase = "idle" | "arming" | "fired" | "wheel" | "sticky";

export interface RowPressState {
  readonly phase: RowPressPhase;
  /** Where the finger went down, in page coordinates. */
  readonly x: number;
  readonly y: number;
  readonly holdMs: number;
  readonly center: { readonly x: number; readonly y: number };
  readonly isLeft: boolean;
  readonly actions: readonly RowWheelAction[];
  readonly activeIndex: number;
}

const IDLE: RowPressState = {
  phase: "idle",
  x: 0,
  y: 0,
  holdMs: 0,
  center: { x: 0, y: 0 },
  isLeft: false,
  actions: [],
  activeIndex: -1,
};

const store = createStore<RowPressState>(IDLE);

export const rowPress = {
  get: store.get,
  useStore: store.useStore,
  arm(input: { readonly x: number; readonly y: number; readonly holdMs: number }): void {
    store.set({ ...IDLE, phase: "arming", x: input.x, y: input.y, holdMs: input.holdMs });
  },
  /** Hold or force fired. Without actions this is the ring pulse only. */
  fire(input: {
    readonly center: { readonly x: number; readonly y: number };
    readonly isLeft: boolean;
    readonly actions: readonly RowWheelAction[];
  }): void {
    store.set((state) => ({
      ...state,
      phase: input.actions.length > 0 ? "wheel" : "fired",
      center: input.center,
      isLeft: input.isLeft,
      actions: input.actions,
      activeIndex: -1,
    }));
  },
  /** Finger moved while the wheel is open. Returns true when the active sector changed to a pick. */
  move(pageX: number, pageY: number): boolean {
    const state = store.get();
    if (state.phase !== "wheel") return false;
    const dx = pageX - state.x;
    const dy = pageY - state.y;
    const engaged = Math.hypot(dx, dy) > WHEEL_ENGAGE_PX;
    const next = engaged
      ? resolveRadialSector({
          dx: pageX - state.center.x,
          dy: pageY - state.center.y,
          count: state.actions.length,
          isLeft: state.isLeft,
          previousSector: state.activeIndex,
        })
      : -1;
    if (next === state.activeIndex) return false;
    store.set({ ...state, activeIndex: next });
    return next >= 0;
  },
  /**
   * Finger lifted. Runs the picked action; when `stickyOnMiss` is false (default when releasing
   * without a drag opens the thread preview), returns cleanly to idle so no scrim overlaps it.
   */
  release(options?: { readonly stickyOnMiss?: boolean }): RowWheelAction | null {
    const state = store.get();
    if (state.phase === "wheel") {
      const picked = state.activeIndex >= 0 ? (state.actions[state.activeIndex] ?? null) : null;
      store.set(
        picked || !options?.stickyOnMiss ? IDLE : { ...state, phase: "sticky", activeIndex: -1 },
      );
      return picked;
    }
    if (state.phase === "arming" || state.phase === "fired") store.set(IDLE);
    return null;
  },
  /** Scroll, swipe, or unmount took the touch. */
  cancel(): void {
    const state = store.get();
    if (state.phase === "arming" || state.phase === "fired" || state.phase === "wheel") {
      store.set(IDLE);
    }
  },
  dismiss(): void {
    store.set(IDLE);
  },
};
