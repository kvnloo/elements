import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import { NavigationContext } from "@react-navigation/native";
import {
  cancelAnimation,
  Easing,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

const Clock = createContext<SharedValue<number> | null>(null);

const subscribeAppState = (onChange: () => void) => {
  const sub = AppState.addEventListener("change", onChange);
  return () => sub.remove();
};
const appIsActive = () => AppState.currentState === "active";

/** One compositor clock for the orb, stopped in the background or for reduced motion. */
export function OrbMotionProvider({ children }: { children: ReactNode }) {
  const clock = useSharedValue(0);
  const reduced = useReducedMotion();
  const active = useSyncExternalStore(subscribeAppState, appIsActive, appIsActive);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts and stops the native reanimated clock while mounted.
  useEffect(() => {
    if (active && !reduced)
      clock.value = withRepeat(withTiming(1, { duration: 6000, easing: Easing.linear }), -1);
    else {
      cancelAnimation(clock);
      clock.value = 0;
    }
    return () => cancelAnimation(clock);
  }, [active, clock, reduced]);
  return <Clock.Provider value={clock}>{children}</Clock.Provider>;
}

export function useOrbClock() {
  return useContext(Clock);
}

const noopSubscribe = () => () => {};
const alwaysFocused = () => true;

/** Whether an ambient loop may run: its screen is focused and motion is allowed. Safe outside a navigator. */
export function useAmbientRunning() {
  const nav = useContext(NavigationContext);
  const focused = useSyncExternalStore(
    nav
      ? (onChange) => {
          const offFocus = nav.addListener("focus", onChange);
          const offBlur = nav.addListener("blur", onChange);
          return () => {
            offFocus();
            offBlur();
          };
        }
      : noopSubscribe,
    nav ? () => nav.isFocused() : alwaysFocused,
    alwaysFocused,
  );
  const reduced = useReducedMotion();
  return focused && !reduced;
}
