import type { MaterialYouPalette, MaterialYouPalettes } from "../../lib/materialYouPalette";
import { themeColorWithContrast } from "../../lib/mobileTheme";

/**
 * Colors pushed from a desktop theme (Noctalia / matugen / pywal `colors.json`, Hyprland dotfiles).
 * Only the three seeds are required; every other role is derived from them when absent.
 */
export interface DesktopColors {
  readonly surface: string;
  readonly onSurface: string;
  readonly primary: string;
  readonly onPrimary?: string;
  readonly surfaceVariant?: string;
  readonly onSurfaceVariant?: string;
  readonly secondary?: string;
  readonly onSecondary?: string;
  readonly tertiary?: string;
  readonly onTertiary?: string;
  readonly error?: string;
  readonly onError?: string;
  readonly outline?: string;
  readonly shadow?: string;
}

const ROLES = [
  "surface",
  "onSurface",
  "primary",
  "onPrimary",
  "surfaceVariant",
  "onSurfaceVariant",
  "secondary",
  "onSecondary",
  "tertiary",
  "onTertiary",
  "error",
  "onError",
  "outline",
  "shadow",
] as const satisfies ReadonlyArray<keyof DesktopColors>;

function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^#?([\da-f]{6})$/iu.exec(value.trim());
  return match?.[1] ? `#${match[1].toLowerCase()}` : null;
}

/**
 * Accepts Noctalia's `mSurface`-style keys or plain `surface` keys, with or without `#`
 * (adb's device shell drops everything after `#`, so senders strip it).
 */
export function parseDesktopColors(raw: unknown): DesktopColors | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const colors: Partial<Record<keyof DesktopColors, string>> = {};
  for (const role of ROLES) {
    const noctaliaKey = `m${role[0]!.toUpperCase()}${role.slice(1)}`;
    const value = normalizeHex(record[role]) ?? normalizeHex(record[noctaliaKey]);
    if (value) colors[role] = value;
  }
  if (!colors.surface || !colors.onSurface || !colors.primary) return null;
  return colors as DesktopColors;
}

function channels(color: string): readonly [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** Straight sRGB mix, so derived roles keep the desktop's hues instead of re-toning them. */
export function mixHex(from: string, to: string, amount: number): string {
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((channel, index) =>
      Math.round(channel + (b[index]! - channel) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

export function desktopColorsToPalette(colors: DesktopColors): MaterialYouPalette {
  const { surface, onSurface, primary } = colors;
  const secondary = colors.secondary ?? primary;
  const tertiary = colors.tertiary ?? secondary;
  const error = colors.error ?? "#e5484d";
  const onSurfaceVariant = colors.onSurfaceVariant ?? mixHex(onSurface, surface, 0.25);
  const primaryContainer = mixHex(surface, primary, 0.3);
  const secondaryContainer = mixHex(surface, secondary, 0.22);
  const tertiaryContainer = mixHex(surface, tertiary, 0.22);
  const errorContainer = mixHex(surface, error, 0.3);
  return {
    primary,
    onPrimary: colors.onPrimary ?? themeColorWithContrast(surface, primary),
    primaryContainer,
    onPrimaryContainer: themeColorWithContrast(mixHex(primary, onSurface, 0.4), primaryContainer),
    inversePrimary: mixHex(primary, surface, 0.35),
    secondaryContainer,
    onSecondaryContainer: themeColorWithContrast(onSurface, secondaryContainer),
    tertiary,
    tertiaryContainer,
    onTertiaryContainer: themeColorWithContrast(onSurface, tertiaryContainer),
    surface,
    onSurface,
    onSurfaceVariant,
    surfaceContainerLowest: mixHex(surface, "#000000", 0.2),
    surfaceContainerLow: mixHex(surface, onSurface, 0.03),
    surfaceContainer: colors.surfaceVariant ?? mixHex(surface, onSurface, 0.06),
    surfaceContainerHigh: mixHex(surface, onSurface, 0.1),
    surfaceContainerHighest: mixHex(surface, onSurface, 0.15),
    errorContainer,
    onErrorContainer: themeColorWithContrast(colors.onError ?? onSurface, errorContainer),
    outline: colors.outline ?? mixHex(surface, onSurface, 0.4),
    outlineVariant: mixHex(surface, onSurface, 0.2),
    scrim: colors.shadow ?? "#000000",
  };
}

/** A desktop theme has one palette; both appearances use it. */
export function desktopColorsToPalettes(colors: DesktopColors | null): MaterialYouPalettes | null {
  if (!colors) return null;
  const palette = desktopColorsToPalette(colors);
  return { light: palette, dark: palette };
}

/** Whether a palette is a light or a dark scheme, from its surface (WCAG relative luminance). */
export function paletteAppearance(palette: { readonly surface: string }): "light" | "dark" {
  const [r, g, b] = channels(palette.surface).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  // 0.179 is where black and white text have equal contrast on the surface.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "light" : "dark";
}

export interface PywalPreset {
  readonly id: string;
  readonly name: string;
  readonly colors: DesktopColors;
}

export const PYWAL_PRESETS: ReadonlyArray<PywalPreset> = [
  {
    id: "noctalia-forgotten",
    name: "Noctalia Forgotten",
    colors: {
      surface: "#181f23",
      onSurface: "#d1deda",
      primary: "#c8be72",
      onPrimary: "#101417",
      secondary: "#c8be72",
      surfaceVariant: "#282d2a",
      outline: "#494c39",
      error: "#e75e78",
    },
  },
  {
    id: "living-night",
    name: "Living Night",
    colors: {
      surface: "#121417",
      onSurface: "#ece6da",
      primary: "#d7b986",
      onPrimary: "#17130d",
      secondary: "#8fb39a",
      surfaceVariant: "#1f2328",
      outline: "#3a4048",
      error: "#e75e78",
    },
  },
  {
    id: "forgotten-ruins",
    name: "Forgotten Ruins",
    colors: {
      surface: "#112122",
      onSurface: "#dae5e7",
      primary: "#90d8df",
      onPrimary: "#0d1a1c",
      secondary: "#72b8a8",
      surfaceVariant: "#1b2f31",
      outline: "#355356",
      error: "#e75e78",
    },
  },
  {
    id: "black-hole",
    name: "Black Hole",
    colors: {
      surface: "#1a1122",
      onSurface: "#e1dae7",
      primary: "#6168d1",
      onPrimary: "#f2f0ff",
      secondary: "#9b7bd8",
      surfaceVariant: "#251a30",
      outline: "#48375a",
      error: "#e75e78",
    },
  },
  {
    id: "abstract-landscape",
    name: "Abstract Landscape",
    colors: {
      surface: "#111622",
      onSurface: "#dadee7",
      primary: "#5990d9",
      onPrimary: "#0c131f",
      secondary: "#74b2c7",
      surfaceVariant: "#1c2434",
      outline: "#384660",
      error: "#e75e78",
    },
  },
  // `.files` themes (LOOK-SPEC-V2 §A3): bg -> surface, surface -> surfaceVariant, accent -> primary.
  {
    id: "liquidglass-clouds",
    name: "LiquidGlass Clouds",
    colors: {
      surface: "#130412",
      onSurface: "#dccddd",
      primary: "#fee5b8",
      surfaceVariant: "#281821",
    },
  },
  {
    id: "blackgold",
    name: "Blackgold",
    colors: {
      surface: "#0d0d0d",
      onSurface: "#ebdbb2",
      primary: "#bfa75d",
      surfaceVariant: "#1f1a12",
    },
  },
  {
    id: "cobalt2",
    name: "Cobalt2",
    colors: {
      surface: "#122738",
      onSurface: "#ffffff",
      primary: "#ffc600",
      surfaceVariant: "#193549",
    },
  },
  {
    id: "crimson-gold",
    name: "Crimson Gold",
    colors: {
      surface: "#300808",
      onSurface: "#eaeaea",
      primary: "#d8b22d",
      surfaceVariant: "#411010",
    },
  },
  {
    id: "cpunk",
    name: "Cpunk",
    colors: {
      surface: "#040303",
      onSurface: "#ffffff",
      primary: "#f76e78",
      surfaceVariant: "#161515",
    },
  },
  {
    id: "aura",
    name: "Aura",
    colors: {
      surface: "#282a36",
      onSurface: "#f8f8f2",
      primary: "#8be9fd",
      surfaceVariant: "#44475a",
    },
  },
];

export function desktopColorsToJson(colors: DesktopColors): string {
  return JSON.stringify(colors);
}
