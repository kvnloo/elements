/* oxlint-disable t3code/no-untranslated-copy -- fork-owned surface; English-only until it graduates. */
import { createPersistedStore } from "../persistedStore";

/** LOOK-SPEC-V2 §A2: tint-first ink glass, never a grey wash. */
export type GlassColorMode = "obsidian" | "vibrant" | "expressive" | "fidelity";

export interface GlassModeTokens {
  readonly label: string;
  readonly tint: string;
  /** Tint alpha over blur. Text-bearing surfaces never go below `GLASS_ALPHA_FLOOR`. */
  readonly alpha: number;
  readonly ink: string;
  readonly accent: string;
  /** Accent used for text; the raw accent may fail 4.5:1 and is rim/fill only. */
  readonly accentText: string;
  readonly rimA: string;
  readonly rimB: string;
  readonly onAccent: string;
}

export const GLASS_ALPHA_FLOOR = 0.78;
/** Dock pill fill: keeps full-ink text ghost through the pill at or under 1.25:1 for every mode. */
export const GLASS_PILL_ALPHA = 0.94;

export const GLASS_MODES: Readonly<Record<GlassColorMode, GlassModeTokens>> = {
  obsidian: {
    label: "Obsidian",
    tint: "#05080a",
    alpha: 0.9,
    ink: "#ece8df",
    accent: "#d7b986",
    accentText: "#d7b986",
    rimA: "#d7b986",
    rimB: "#ffffff",
    onAccent: "#1a1409",
  },
  vibrant: {
    label: "Vibrant",
    tint: "#081306",
    alpha: 0.8,
    ink: "#f1eee4",
    accent: "#7be08a",
    accentText: "#7be08a",
    rimA: "#7be08a",
    rimB: "#d7f5dc",
    onAccent: "#06140a",
  },
  expressive: {
    label: "Expressive",
    tint: "#120a22",
    alpha: 0.8,
    ink: "#f4eeff",
    accent: "#be78d1",
    accentText: "#d7a3e6",
    rimA: "#75a4cd",
    rimB: "#be78d1",
    onAccent: "#14061a",
  },
  fidelity: {
    label: "Fidelity",
    tint: "#0a1420",
    alpha: 0.84,
    ink: "#e8eef4",
    accent: "#75a4cd",
    accentText: "#8db6da",
    rimA: "#75a4cd",
    rimB: "#c9dff0",
    onAccent: "#06121c",
  },
};

export const GLASS_MODE_ORDER: ReadonlyArray<GlassColorMode> = [
  "obsidian",
  "vibrant",
  "expressive",
  "fidelity",
];

function parseMode(raw: string): GlassColorMode | null {
  return (GLASS_MODE_ORDER as ReadonlyArray<string>).includes(raw) ? (raw as GlassColorMode) : null;
}

const modeStore = createPersistedStore<GlassColorMode>(
  "z0.glass.colorMode",
  "obsidian",
  parseMode,
  (value) => value,
);

export function useGlassColorMode(): GlassColorMode {
  return modeStore.useStore((value) => value);
}

export function setGlassColorMode(mode: GlassColorMode): void {
  modeStore.persist(mode);
}

/** `#rrggbb` + alpha -> `rgba()`. */
export function tintRgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

export interface GlassSurfaceStyle {
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly borderTopColor: string;
  readonly borderBottomColor: string;
  readonly borderWidth: number;
  readonly shadowColor: string;
  readonly shadowOpacity: number;
  readonly shadowRadius: number;
  readonly shadowOffset: { readonly width: number; readonly height: number };
  readonly elevation: number;
}

/**
 * Deep tinted ink with an accent rim, a specular top edge and a partner-colour bottom edge
 * (RN has no per-corner gradient border, so the 45deg rim is approximated per edge).
 */
export function glassSurfaceStyle(mode: GlassColorMode, alpha?: number): GlassSurfaceStyle {
  const t = GLASS_MODES[mode];
  const a = Math.max(alpha ?? t.alpha, GLASS_ALPHA_FLOOR);
  return {
    backgroundColor: tintRgba(t.tint, a),
    borderColor: tintRgba(t.rimA, 0.55),
    borderTopColor: "rgba(255,255,255,0.30)",
    borderBottomColor: tintRgba(t.rimB, 0.4),
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.55,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  };
}
