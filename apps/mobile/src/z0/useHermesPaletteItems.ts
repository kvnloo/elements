/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only. */
import { hermesPaletteEntries } from "@t3tools/z0-hermes/palette";
import { routineActions } from "@t3tools/z0-hermes/routines";
import { useMemo } from "react";

import type { CommandPaletteItem } from "../features/keyboard/commandPaletteItems";
import { hermesClient, hermesStore, refreshHermes } from "./hermes-store";

/**
 * Command-palette actions backed by the gateway snapshot. Empty when no gateway is linked, so the
 * palette gains nothing until Hermes is connected. `open` navigates to the Hermes screen.
 */
export function useHermesPaletteItems(open: () => void): ReadonlyArray<CommandPaletteItem> {
  const snapshot = hermesStore.useStore((s) => s.snapshot);
  const linked = hermesStore.useStore((s) => s.link !== null);
  return useMemo(() => {
    const base: CommandPaletteItem = {
      key: "hermes:open",
      kind: "action",
      title: "Hermes",
      detail: linked ? "bots · kanban · routines" : "connect gateway",
      searchTerms: ["hermes", "kanban", "routines", "cron", "bots", "gateway"],
      run: open,
    };
    return [
      base,
      ...hermesPaletteEntries(snapshot).map((entry): CommandPaletteItem => ({
        key: entry.key,
        kind: "action",
        title: entry.title,
        detail: entry.detail,
        searchTerms: [...entry.searchTerms],
        run: () => {
          const { intent } = entry;
          if (intent.type !== "routine") return open();
          const client = hermesClient();
          const routine = snapshot.routines?.value.find((r) => r.id === intent.routineId);
          if (!client || !routine) return open();
          const act = intent.verb === "run-now" ? routineActions.runNow : routineActions.toggle;
          void act(client, routine).then(() => refreshHermes(true));
        },
      })),
    ];
  }, [snapshot, linked, open]);
}
