import { lazyScreen } from "../../lib/lazyScreen";

/**
 * Review comment cards render only for thread messages that carry inline review comments, so the
 * diff/markdown subtree they pull in stays out of cold start.
 */
export const LazyReviewCommentCard = lazyScreen(
  () => (require("./ReviewCommentCard") as typeof import("./ReviewCommentCard")).ReviewCommentCard,
);
