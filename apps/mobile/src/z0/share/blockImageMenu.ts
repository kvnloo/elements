import { msg } from "gt-react-native";

export type BlockImageAction = "copy-image" | "share-image";

/** The two image items every block menu appends, with monochrome SF Symbols. */
export const BLOCK_IMAGE_MENU_ACTIONS = [
  { id: "copy-image", title: msg("Copy as Image"), image: "photo" },
  { id: "share-image", title: msg("Share as Image"), image: "square.and.arrow.up" },
] as const;

export function isBlockImageAction(event: string): event is BlockImageAction {
  return event === "copy-image" || event === "share-image";
}
