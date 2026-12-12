import { over, parse, type Rgb } from "./themeContrastAudit";

function toHex(color: Rgb): string {
  return `#${color
    .map((channel) =>
      Math.round(Math.min(255, Math.max(0, channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/**
 * The opaque colors glass text actually lands on: each layer (screen, optional surface, optional
 * text plate) composited over the root tint over the worst-case black and white wallpapers.
 * Null when glass is off (no root), so callers keep their solid-surface contrast math.
 */
export function glassTextBackdrops(layers: {
  readonly root: string | undefined;
  readonly screen: string;
  readonly surface?: string | undefined;
  readonly plate?: string | undefined;
}): ReadonlyArray<string> | null {
  const root = layers.root === undefined ? null : parse(layers.root);
  if (!root) return null;
  const stack = [layers.screen, layers.surface, layers.plate]
    .map((layer) => (layer === undefined ? null : parse(layer)))
    .filter((layer) => layer !== null);
  return ([[0, 0, 0], [255, 255, 255]] as const).map((wallpaper) =>
    toHex(stack.reduce<Rgb>((under, layer) => over(layer, under), over(root, wallpaper))),
  );
}
