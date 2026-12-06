import type { CommandPaletteItem } from "../../features/keyboard/commandPaletteItems";
import { runZ0ActionVisibly } from "./notice";
import { Z0_ACTION_IDS, Z0_ACTIONS } from "./z0Action";

/** Click surface: every preset of every action, built from the same registry Text and Voice use. */
export const Z0_ACTION_PALETTE_ITEMS: ReadonlyArray<CommandPaletteItem> = Z0_ACTION_IDS.flatMap(
  (id) =>
    Z0_ACTIONS[id].palette.map((preset): CommandPaletteItem => ({
      key: `z0action:${id}:${JSON.stringify(preset.args)}`,
      kind: "action",
      title: preset.title,
      detail: preset.detail,
      searchTerms: [id.replaceAll("_", " "), ...Z0_ACTIONS[id].slash, preset.title],
      run: () => void runZ0ActionVisibly(id, preset.args),
    })),
);
