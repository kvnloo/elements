/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { paletteAppearance, parseDesktopColors, type DesktopColors } from "../glass/desktopColors";
import { createStore } from "../store";

export interface EphemeralPalette {
  readonly id?: string;
  readonly name: string;
  readonly colors: DesktopColors;
  readonly appearance: "light" | "dark";
}

const MAX_PALETTE_NAME_LENGTH = 80;

const HEX_COLOR = /^#?([\da-f]{6})$/iu;

function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = HEX_COLOR.exec(value.trim());
  return match?.[1] ? `#${match[1].toLowerCase()}` : null;
}

function firstHex(record: Record<string, unknown>, keys: ReadonlyArray<string>): string | null {
  for (const key of keys) {
    const hex = normalizeHex(record[key]);
    if (hex !== null) return hex;
  }
  return null;
}

function sanitizeName(value: unknown): string {
  if (typeof value !== "string") return "Custom palette";
  const cleaned = value.trim().replace(/\s+/gu, " ").slice(0, MAX_PALETTE_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : "Custom palette";
}

function sanitizeId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 64);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Parses a dynamic runtime color palette from DesktopColors (`surface`, `onSurface`, `primary`),
 * Noctalia (`mSurface`, ...), Omarchy (`ground`, `ink`, `accent`, `lift`, `pit`, `mute`,
 * `on_accent`, `accent_small`), or generic web tokens (`background`, `foreground`, `card`, `border`).
 * Strictly validates 6-digit hex colors so untrusted input can never inject CSS or bad values.
 */
export function parseEphemeralPalette(raw: unknown): EphemeralPalette | null {
  let candidate = raw;
  if (typeof candidate === "string") {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return null;
    }
  }
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  const nested =
    typeof record.colors === "object" && record.colors !== null && !Array.isArray(record.colors)
      ? (record.colors as Record<string, unknown>)
      : record;

  let colors = parseDesktopColors(nested);
  if (!colors) {
    const surface = firstHex(nested, [
      "surface",
      "mSurface",
      "ground",
      "background",
      "canvas",
      "bg",
    ]);
    const onSurface = firstHex(nested, [
      "onSurface",
      "mOnSurface",
      "ink",
      "foreground",
      "text",
      "fg",
    ]);
    const primary = firstHex(nested, ["primary", "mPrimary", "accent", "messageAction", "ac"]);
    if (!surface || !onSurface || !primary) return null;

    const onPrimary = firstHex(nested, [
      "onPrimary",
      "mOnPrimary",
      "on_accent",
      "onAccent",
      "primaryForeground",
      "accentForeground",
    ]);
    const surfaceVariant = firstHex(nested, [
      "surfaceVariant",
      "mSurfaceVariant",
      "lift",
      "card",
      "muted",
      "bg2",
    ]);
    const onSurfaceVariant = firstHex(nested, [
      "onSurfaceVariant",
      "mOnSurfaceVariant",
      "mutedForeground",
      "secondaryLabel",
      "fgd",
    ]);
    const secondary = firstHex(nested, ["secondary", "mSecondary", "accent_small", "accentSmall"]);
    const tertiary = firstHex(nested, ["tertiary", "mTertiary"]);
    const outline = firstHex(nested, ["outline", "mOutline", "mute", "border", "ib"]);
    const error = firstHex(nested, ["error", "mError", "danger", "destructive"]);
    const shadow = firstHex(nested, ["shadow", "mShadow", "pit", "bg0"]);

    colors = {
      surface,
      onSurface,
      primary,
      ...(onPrimary ? { onPrimary } : {}),
      ...(surfaceVariant ? { surfaceVariant } : {}),
      ...(onSurfaceVariant ? { onSurfaceVariant } : {}),
      ...(secondary ? { secondary } : {}),
      ...(tertiary ? { tertiary } : {}),
      ...(outline ? { outline } : {}),
      ...(error ? { error } : {}),
      ...(shadow ? { shadow } : {}),
    };
  }

  const explicitAppearance =
    record.appearance === "light" || record.appearance === "dark"
      ? record.appearance
      : typeof record.light === "boolean"
        ? record.light
          ? "light"
          : "dark"
        : undefined;
  const appearance = explicitAppearance ?? paletteAppearance(colors);
  const id = sanitizeId(record.id ?? record.slug);
  const name = sanitizeName(record.name ?? record.label ?? record.title ?? id);

  return {
    ...(id ? { id } : {}),
    name,
    colors,
    appearance,
  };
}

/**
 * In-memory live palette override used for instant theme previewing (voice, ephemeral UI,
 * multi-theme cycling) without disk churn or activity relaunch.
 */
export const ephemeralPaletteStore = createStore<EphemeralPalette | null>(null);

export function applyEphemeralPalette(palette: EphemeralPalette): void {
  ephemeralPaletteStore.set(palette);
}

export function clearEphemeralPalette(): void {
  if (ephemeralPaletteStore.get() !== null) {
    ephemeralPaletteStore.set(null);
  }
}
