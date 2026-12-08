/**
 * Timeline of a press on a row (Sound Atlas `pressable`): a ring arms under the finger after
 * `PRESS_ARM_DELAY_MS` and grows until the hold fires (or a force press fires it early). Once
 * fired, a drag beyond `WHEEL_ENGAGE_PX` is the wheel stroke.
 */
export const PRESS_ARM_DELAY_MS = 110;
export const WHEEL_ENGAGE_PX = 20;
