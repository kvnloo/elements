import * as SecureStore from "expo-secure-store";

import { LANES_KIT_ORBS, LANES_KIT_THEMES } from "./vendor/lanes-kit/options.generated";
import type { KitOrb, KitTheme } from "./voice-lanes-host";

export type VoiceOrbOption = "classic" | KitOrb;

export interface VoiceOrbStyle {
  readonly orb: VoiceOrbOption;
  readonly theme: KitTheme;
  readonly followAppTheme?: boolean;
  readonly sizeDp?: number;
}

export interface FloatingOrbConfigPayload {
  readonly orb: KitOrb;
  readonly theme: KitTheme;
  readonly sizeDp: number;
  readonly followAppTheme: boolean;
}

export const DEFAULT_ORB_SIZE_DP = 168;
export const MIN_ORB_SIZE_DP = 96;
export const MAX_ORB_SIZE_DP = 260;

export const DEFAULT_ORB_STYLE: VoiceOrbStyle = {
  orb: "jarvis-orb",
  theme: "jarvis",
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

function clampSizeDp(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.max(MIN_ORB_SIZE_DP, Math.min(MAX_ORB_SIZE_DP, Math.round(raw)));
}

export function normalizeOrbStyle(raw: unknown): VoiceOrbStyle {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return DEFAULT_ORB_STYLE;
  const candidate = raw as {
    orb?: unknown;
    theme?: unknown;
    followAppTheme?: unknown;
    sizeDp?: unknown;
  };
  const orb =
    candidate.orb === "classic" ||
    (typeof candidate.orb === "string" && KIT_ORBS.has(candidate.orb))
      ? (candidate.orb as VoiceOrbOption)
      : DEFAULT_ORB_STYLE.orb;
  const theme =
    typeof candidate.theme === "string" && KIT_THEMES.has(candidate.theme)
      ? (candidate.theme as KitTheme)
      : DEFAULT_ORB_STYLE.theme;
  const sizeDp = clampSizeDp(candidate.sizeDp);
  const followAppTheme =
    typeof candidate.followAppTheme === "boolean" ? candidate.followAppTheme : undefined;
  return {
    orb,
    theme,
    ...(followAppTheme !== undefined ? { followAppTheme } : {}),
    ...(sizeDp !== undefined ? { sizeDp } : {}),
  };
}

/**
 * Converts Elements' orb style into the validated contract consumed by the standalone
 * `app.zer0.z0live` floating Orbitals orb (`z0live.action.SET_ORB_CONFIG`).
 */
export function buildFloatingOrbConfigPayload(style: VoiceOrbStyle): FloatingOrbConfigPayload {
  const normalized = normalizeOrbStyle(style);
  return {
    orb: normalized.orb === "classic" ? "thinking-orbs" : normalized.orb,
    theme: normalized.theme,
    sizeDp: normalized.sizeDp ?? DEFAULT_ORB_SIZE_DP,
    followAppTheme: normalized.followAppTheme ?? false,
  };
}

/** Pushes orb configuration live to standalone `app.zer0.z0live` on Android (no-op elsewhere). */
export function syncFloatingOrbToZ0Live(style: VoiceOrbStyle): void {
  try {
    const rn = require("react-native") as { Platform?: { OS?: string } };
    if (rn.Platform?.OS !== "android") return;
    const payload = buildFloatingOrbConfigPayload(style);
    const { requireNativeModule } = require("expo") as typeof import("expo");
    const native = requireNativeModule<{
      syncFloatingOrbConfig?: (
        orb: string,
        theme: string,
        sizeDp: number,
        followAppTheme: boolean,
      ) => void;
    }>("Z0CallService");
    native.syncFloatingOrbConfig?.(
      payload.orb,
      payload.theme,
      payload.sizeDp,
      payload.followAppTheme,
    );
  } catch {
    /* Non-fatal: standalone z0live may not be installed or native module unavailable in tests. */
  }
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
  const normalized = normalizeOrbStyle(style);
  try {
    await SecureStore.setItemAsync(ORB_STYLE_KEY, JSON.stringify(normalized));
  } catch {
    /* Non-fatal: the active in-memory selection still applies for this session. */
  }
  syncFloatingOrbToZ0Live(normalized);
}
