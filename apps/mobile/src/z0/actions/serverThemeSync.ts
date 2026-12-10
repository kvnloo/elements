import type { EnvironmentTheme } from "@t3tools/contracts";

import { parseEphemeralPalette, type EphemeralPalette } from "./ephemeralPalette";

function expandHex(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  const short = /^#?([\da-f])([\da-f])([\da-f])$/iu.exec(trimmed);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  }
  const full = /^#?([\da-f]{6})$/iu.exec(trimmed);
  return full?.[1] ? `#${full[1].toLowerCase()}` : undefined;
}

/**
 * Converts a server-published `EnvironmentTheme` (from `t3_theme_set`) into a mobile
 * `EphemeralPalette` so desktop/server theme switches paint Elements mobile live too.
 */
export function environmentThemeToEphemeralPalette(
  theme: EnvironmentTheme,
): EphemeralPalette | null {
  const variantColors = theme.variants?.[theme.appearance];
  const merged: Record<string, unknown> = {
    ...theme.colors,
    ...variantColors,
  };
  const surface =
    expandHex(merged.canvas) ??
    expandHex(theme.canvas) ??
    expandHex(merged.surface) ??
    (theme.appearance === "light" ? "#f6f7f9" : "#121417");
  const primary =
    expandHex(merged.accent) ??
    expandHex(merged.messageAction) ??
    expandHex(theme.accent) ??
    (theme.appearance === "light" ? "#7c5d1e" : "#d7b986");
  const onSurface =
    expandHex(merged.text) ??
    expandHex(merged.foreground) ??
    (theme.appearance === "light" ? "#14161a" : "#ece6da");
  const surfaceVariant = expandHex(merged.surface) ?? expandHex(merged.muted);
  const onPrimary = expandHex(merged.accentForeground) ?? expandHex(merged.messageActionForeground);
  const outline = expandHex(merged.border);
  const error = expandHex(merged.error);

  return parseEphemeralPalette({
    id: theme.id,
    name: theme.name,
    appearance: theme.appearance,
    surface,
    onSurface,
    primary,
    ...(onPrimary ? { onPrimary } : {}),
    ...(surfaceVariant && surfaceVariant !== surface ? { surfaceVariant } : {}),
    ...(outline ? { outline } : {}),
    ...(error ? { error } : {}),
  });
}

export interface ServerThemeRevision {
  readonly defaultTheme: string;
  readonly defaultThemeSetAt: string;
  readonly defaultAppearance: string;
  readonly defaultAppearanceSetAt: string;
}

export function serverThemeGeneration(rev: ServerThemeRevision): string {
  return `${rev.defaultTheme}|${rev.defaultThemeSetAt}|${rev.defaultAppearance}|${rev.defaultAppearanceSetAt}`;
}
