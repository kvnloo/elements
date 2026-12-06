/* oxlint-disable t3code/no-untranslated-copy -- fork-owned launcher labels; English-only. */
import type { Action } from "expo-quick-actions";

import { Z0LIVE_ENABLED } from "./flag";

const SHORTCUT_ICON = "shortcut_icon";

/** Launcher destinations the z0 fork owns. Allowlisted by `shortcutHref`. */
export const Z0_SHORTCUT_HREFS: ReadonlyArray<string> = ["/z0/call", "/z0/hermes"];

/** Live Voice only exists on z0live builds; Hermes (board, routines, bots) is always available. */
export function z0ShortcutActions(): Action[] {
  return [
    ...(Z0LIVE_ENABLED
      ? [
          {
            id: "z0-live-voice",
            title: "Live Voice",
            icon: SHORTCUT_ICON,
            params: { href: "/z0/call" },
          },
        ]
      : []),
    { id: "z0-hermes", title: "Hermes", icon: SHORTCUT_ICON, params: { href: "/z0/hermes" } },
  ];
}
