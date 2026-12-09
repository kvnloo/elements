import type { ComponentType } from "react";

/**
 * A route screen whose module is evaluated on first render, not at app start. `load` must be a
 * `require()` so Metro keeps the module out of the launch path.
 */
export function lazyScreen<P extends object>(load: () => ComponentType<P>): ComponentType<P> {
  let resolved: ComponentType<P> | undefined;
  const resolve = () => {
    if (!resolved) resolved = load();
    return resolved;
  };
  function LazyScreen(props: P) {
    const Screen = resolve();
    return <Screen {...props} />;
  }
  return LazyScreen;
}
