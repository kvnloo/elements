import { lazyScreen } from "../lib/lazyScreen";

/**
 * The context preview sheet only mounts after the user taps a composer/thread context chip, so
 * its module subtree (review diff rendering, markdown, file preview) stays out of cold start.
 */
export const LazyComposerContextSheet = lazyScreen(
  () =>
    (require("./ComposerContextSheet") as typeof import("./ComposerContextSheet"))
      .ComposerContextSheet,
);
