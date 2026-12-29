/* oxlint-disable t3code/no-mock-soup-in-tests -- unit test stubbing Expo/React Native native modules in Node Vitest. */
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
}));

import {
  buildFloatingOrbConfigPayload,
  DEFAULT_ORB_SIZE_DP,
  DEFAULT_ORB_STYLE,
  MAX_ORB_SIZE_DP,
  MIN_ORB_SIZE_DP,
  normalizeOrbStyle,
  resolveVoiceKitThemeForApp,
} from "./orb-style";

describe("orb-style floating z0live sync contract", () => {
  it("normalizes unknown orb/theme inputs back to defaults and clamps sizeDp", () => {
    expect(normalizeOrbStyle(null)).toEqual(DEFAULT_ORB_STYLE);
    expect(
      normalizeOrbStyle({ orb: "evil", theme: "bogus", sizeDp: 9999, followAppTheme: true }),
    ).toEqual({
      orb: "jarvis-orb",
      theme: "jarvis",
      followAppTheme: true,
      sizeDp: MAX_ORB_SIZE_DP,
    });
    expect(normalizeOrbStyle({ orb: "ice-orb", theme: "glass", sizeDp: 10 })).toEqual({
      orb: "ice-orb",
      theme: "glass",
      sizeDp: MIN_ORB_SIZE_DP,
    });
  });

  it("maps classic orb cleanly onto thinking-orbs for the floating Orbitals stage", () => {
    expect(
      buildFloatingOrbConfigPayload({ orb: "classic", theme: "dash", followAppTheme: true }),
    ).toEqual({
      orb: "thinking-orbs",
      theme: "dash",
      sizeDp: DEFAULT_ORB_SIZE_DP,
      followAppTheme: true,
    });
  });

  it("maps light/dark/glass appearance onto cohesive Orbitals themes", () => {
    expect(resolveVoiceKitThemeForApp("light", "full")).toBe("paper");
    expect(resolveVoiceKitThemeForApp("dark", "full")).toBe("glass");
    expect(resolveVoiceKitThemeForApp("dark", "off")).toBe("dash");
  });
});
