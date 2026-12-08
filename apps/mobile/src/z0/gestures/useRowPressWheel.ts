import { clampRadialCenter } from "@t3tools/z0-gestures/radial-wheel";
import { useRef } from "react";
import { useWindowDimensions } from "react-native";

import { FORCE_TOUCH_HOLD_MS, shouldTriggerForceTouch } from "../thread/threadPreviewLogic";
import { useZ0Handedness } from "./useZ0Handedness";
import { rowPress, type RowWheelAction } from "./rowPressStore";
import { z0Haptics } from "./z0Haptics";

export const ROW_WHEEL_RADIUS = 88;

interface TouchNative {
  readonly nativeEvent: {
    readonly pageX?: number;
    readonly pageY?: number;
    readonly force?: number;
  };
}

/**
 * Sound Atlas press (ring + pressure-delta trigger) feeding the Dash radial wheel. A force press
 * or hold fires `onFire` (the row opens its popup preview) and opens the wheel; dragging across
 * a slot and lifting runs that slot's action. `triggeredRef` lets the row swallow the press that
 * ends a fired gesture.
 */
export function useRowPressWheel(input: {
  readonly enabled: boolean;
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

  if (!input.enabled) return { handlers: undefined, triggeredRef } as const;

  const fire = (pageX: number, pageY: number) => {
    if (triggeredRef.current) return;
    triggeredRef.current = true;
    z0Haptics.press(input.reducedMotion);
    const center = clampRadialCenter(pageX, pageY, width, height, ROW_WHEEL_RADIUS + 20);
    rowPress.fire({ center, isLeft: layout.isLeft, actions: input.actions() });
    input.onFire(pageY);
  };

  const handlers = {
    delayLongPress: FORCE_TOUCH_HOLD_MS,
    onPressIn: (event: TouchNative) => {
      const { pageX = 0, pageY = 0, force } = event.nativeEvent;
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
      const { pageX = start.x, pageY = start.y, force } = event.nativeEvent;
      if (triggeredRef.current) {
        if (rowPress.move(pageX, pageY)) z0Haptics.touch(input.reducedMotion);
        return;
      }
      const movedPx = Math.hypot(pageX - start.x, pageY - start.y);
      if (
        shouldTriggerForceTouch({ baselineForce: start.baseline, currentForce: force, movedPx })
      ) {
        fire(start.x, start.y);
      }
    },
    onLongPress: () => {
      fire(startRef.current.x, startRef.current.y);
    },
    onPressOut: () => {
      const picked = rowPress.release();
      if (picked) {
        z0Haptics.keep(input.reducedMotion);
        picked.onSelect();
      }
    },
  };

  return { handlers, triggeredRef } as const;
}
