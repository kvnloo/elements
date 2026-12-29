import { createStore } from "./store";

/**
 * Turbo adds the vllm-sr router lane to the fast tier for a call. In memory on purpose: the broker
 * also lets a spoken "turbo" lapse, so a call never starts in a mode the user forgot they set.
 */
export const turboLane = createStore<boolean>(false);

/** The session-context field sent to the z0live broker; absent means "follow the conductor". */
export function laneContext(turbo: boolean): { lane_mode?: "turbo" } {
  return turbo ? { lane_mode: "turbo" } : {};
}
