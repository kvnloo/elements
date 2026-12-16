import type { ComponentType } from "react";

import { lazyScreen } from "./lazyScreen";
import { useLaunchSettled } from "./launchSettled";

/**
 * A root host that renders nothing until the first frame has latched, then evaluates its module
 * and mounts it. `load` must be a `require()` so Metro keeps the module out of the launch path.
 */
export function afterLaunchSettled<P extends object>(
  load: () => ComponentType<P>,
  useSettled: () => boolean = useLaunchSettled,
): ComponentType<P> {
  const Host = lazyScreen(load);
  function AfterLaunchSettled(props: P) {
    return useSettled() ? <Host {...props} /> : null;
  }
  return AfterLaunchSettled;
}
