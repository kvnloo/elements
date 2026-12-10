import { clampRadialCenter } from "@t3tools/z0-gestures/radial-wheel";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useWindowDimensions } from "react-native";

import {
  FORCE_TOUCH_HOLD_MS,
  FORCE_TOUCH_SLOP_PX,
  shouldTriggerForceTouch,
} from "../thread/threadPreviewLogic";
import { useZ0Handedness } from "./useZ0Handedness";
import { rowPress, type RowWheelAction } from "./rowPressStore";
import { z0Haptics } from "./z0Haptics";

export const ROW_WHEEL_RADIUS = 88;
const ARM_CANCEL_SLOP_PX = FORCE_TOUCH_SLOP_PX * 1.5;

interface TouchNative {
  readonly nativeEvent: {
    readonly pageX?: number;
    readonly pageY?: number;
    readonly force?: number;
  };
}

/**
 * Sound Atlas press (ring + pressure-delta trigger) feeding the Dash radial wheel. A force press
 * or hold blooms the radial wheel while the finger stays down; dragging onto a slot and lifting
 * runs that slot's quick action, while lifting without dragging dismisses the wheel cleanly and
 * runs `onFire` (opening the floating popup preview and attaching the thread).
 */
export function useRowPressWheel(input: {
  readonly enabled: boolean;
  /** Row identity; a recycled row rebinding to another thread must not inherit a fired press. */
  readonly identity?: string;
  readonly actions: () => readonly RowWheelAction[];
  readonly onFire: (pageY: number) => void;
  readonly reducedMotion: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const { layout } = useZ0Handedness();
  const triggeredRef = useRef(false);
  const startRef = useRef<{ x: number; y: number; baseline: number | null }>({
    x: 0,
    y: 0,
    baseline: null,
  });

  const identityRef = useRef(input.identity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a recycled row keeps its refs, so a fired-press flag from the previous thread is cleared when the identity changes
  useLayoutEffect(() => {
    if (identityRef.current === input.identity) return;
    identityRef.current = input.identity;
    triggeredRef.current = false;
  }, [input.identity]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears an active press ring/wheel if the row unmounts mid-gesture
  useEffect(() => () => rowPress.cancel(), []);

  if (!input.enabled) return { handlers: undefined, triggeredRef } as const;

  const fire = (pageX: number, pageY: number) => {
    if (triggeredRef.current) return;
    triggeredRef.current = true;
    z0Haptics.press(input.reducedMotion);
    const center = clampRadialCenter(pageX, pageY, width, height, ROW_WHEEL_RADIUS + 20);
    rowPress.fire({ center, isLeft: layout.isLeft, actions: input.actions() });
  };

  const handlers = {
    delayLongPress: FORCE_TOUCH_HOLD_MS,
    onPressIn: (event: TouchNative) => {
      const pageX = event.nativeEvent.pageX ?? 0;
      const pageY = event.nativeEvent.pageY ?? 0;
      const force = event.nativeEvent.force;
      triggeredRef.current = false;
      startRef.current = {
        x: pageX,
        y: pageY,
        baseline: typeof force === "number" && Number.isFinite(force) ? force : null,
      };
      z0Haptics.touch(input.reducedMotion);
      rowPress.arm({ x: pageX, y: pageY, holdMs: FORCE_TOUCH_HOLD_MS });
    },
    onTouchMove: (event: TouchNative) => {
      const start = startRef.current;
      const pageX = event.nativeEvent.pageX ?? start.x;
      const pageY = event.nativeEvent.pageY ?? start.y;
      const force = event.nativeEvent.force;
      if (triggeredRef.current) {
        if (rowPress.move(pageX, pageY)) z0Haptics.touch(input.reducedMotion);
        return;
      }
      const movedPx = Math.hypot(pageX - start.x, pageY - start.y);
      if (
        shouldTriggerForceTouch({ baselineForce: start.baseline, currentForce: force, movedPx })
      ) {
        fire(start.x, start.y);
      } else if (movedPx > ARM_CANCEL_SLOP_PX) {
        rowPress.cancel();
      }
    },
    onTouchCancel: () => {
      triggeredRef.current = false;
      rowPress.cancel();
    },
    onLongPress: () => {
      fire(startRef.current.x, startRef.current.y);
    },
    onPressOut: () => {
      const wasFired = triggeredRef.current;
      const picked = rowPress.release({ stickyOnMiss: false });
      if (picked) {
        z0Haptics.keep(input.reducedMotion);
        picked.onSelect();
      } else if (wasFired) {
        input.onFire(startRef.current.y);
      }
    },
  };

  return { handlers, triggeredRef } as const;
}
