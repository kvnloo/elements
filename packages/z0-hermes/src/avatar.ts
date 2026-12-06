/**
 * Deterministic bot avatars (PARITY #11): own art, no Nous assets. The same bot name always maps
 * to the same geometry and palette, so a bot is recognisable across devices without an upload.
 * An uploaded image, when present, replaces this at the call site.
 */

export type AvatarShape = "circle" | "squircle" | "diamond" | "hexagon" | "triangle" | "ring";
const SHAPES: ReadonlyArray<AvatarShape> = [
  "circle",
  "squircle",
  "diamond",
  "hexagon",
  "triangle",
  "ring",
];

export interface BotAvatar {
  readonly shape: AvatarShape;
  /** Background/primary hue, degrees 0-359. */
  readonly hue: number;
  /** Accent hue, offset so the pair always contrasts. */
  readonly accentHue: number;
  /** Rotation in degrees, 0-359, in 15-degree steps. */
  readonly rotation: number;
  /** One or two uppercase characters. */
  readonly initials: string;
}

/** FNV-1a 32-bit. Stable across platforms and runtimes. */
export function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function initialsOf(name: string): string {
  const parts = name
    .trim()
    .split(/[\s._-]+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return "?";
  const first = parts[0]!;
  const second = parts[1];
  return (second ? first[0]! + second[0]! : first.slice(0, 2)).toUpperCase();
}

export function avatarFor(botName: string): BotAvatar {
  const key = botName.trim().toLowerCase();
  const h = hash32(key);
  const hue = h % 360;
  return {
    shape: SHAPES[(h >>> 9) % SHAPES.length]!,
    hue,
    accentHue: (hue + 150 + ((h >>> 17) % 60)) % 360,
    rotation: ((h >>> 5) % 24) * 15,
    initials: initialsOf(botName),
  };
}
