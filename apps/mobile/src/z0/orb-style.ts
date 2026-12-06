import * as SecureStore from "expo-secure-store";

import { LANES_KIT_ORBS, LANES_KIT_THEMES } from "./vendor/lanes-kit/options.generated";
import type { KitOrb, KitTheme } from "./voice-lanes-host";

export type VoiceOrbOption = "classic" | KitOrb;

export interface VoiceOrbStyle {
  readonly orb: VoiceOrbOption;
  readonly theme: KitTheme;
  readonly followAppTheme?: boolean;
}

export const DEFAULT_ORB_STYLE: VoiceOrbStyle = {
  orb: "jarvis-orb",
  theme: "dash",
  followAppTheme: true,
};

/** Maps the active app theme appearance & glass state onto a cohesive lanes-kit palette. */
export function resolveVoiceKitThemeForApp(
  appearance: "light" | "dark",
  windowGlass: string,
): KitTheme {
  if (appearance === "light") return "paper";
  return windowGlass !== "off" ? "glass" : "dash";
}

export const VOICE_ORB_OPTIONS: readonly VoiceOrbOption[] = [
  "jarvis-orb",
  "ice-orb",
  "thinking-orbs",
  "classic",
];

export const VOICE_THEME_OPTIONS: readonly KitTheme[] = LANES_KIT_THEMES;

const ORB_STYLE_KEY = "t3code.z0live.orb.v1";
const KIT_ORBS = new Set<string>(LANES_KIT_ORBS);
const KIT_THEMES = new Set<string>(LANES_KIT_THEMES);

function normalizeOrbStyle(raw: unknown): VoiceOrbStyle {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return DEFAULT_ORB_STYLE;
  const candidate = raw as { orb?: unknown; theme?: unknown };
  const orb =
    candidate.orb === "classic" ||
    (typeof candidate.orb === "string" && KIT_ORBS.has(candidate.orb))
      ? (candidate.orb as VoiceOrbOption)
      : DEFAULT_ORB_STYLE.orb;
  const theme =
    typeof candidate.theme === "string" && KIT_THEMES.has(candidate.theme)
      ? (candidate.theme as KitTheme)
      : DEFAULT_ORB_STYLE.theme;
  const followAppTheme =
    typeof (candidate as { followAppTheme?: unknown }).followAppTheme === "boolean"
      ? (candidate as { followAppTheme: boolean }).followAppTheme
      : true;
  return { orb, theme, followAppTheme };
}

export async function loadOrbStyle(): Promise<VoiceOrbStyle> {
  try {
    const raw = await SecureStore.getItemAsync(ORB_STYLE_KEY);
    if (!raw) return DEFAULT_ORB_STYLE;
    return normalizeOrbStyle(JSON.parse(raw));
  } catch {
    return DEFAULT_ORB_STYLE;
  }
}

export async function saveOrbStyle(style: VoiceOrbStyle): Promise<void> {
  try {
    await SecureStore.setItemAsync(ORB_STYLE_KEY, JSON.stringify(normalizeOrbStyle(style)));
  } catch {
    /* Non-fatal: the active in-memory selection still applies for this session. */
  }
}
