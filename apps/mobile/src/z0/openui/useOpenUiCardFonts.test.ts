import { beforeEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  os: "android",
  loadAsync: vi.fn<(map: Record<string, number>) => Promise<void>>(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
}));
vi.mock("expo-font", () => ({ loadAsync: harness.loadAsync }));
vi.mock("./openUiCardFontAssets", () => {
  const face = (family: string) => ({ family, source: family.length });
  const set = (n: string) => ({
    regular: face(`${n}-Regular`),
    medium: face(`${n}-Medium`),
    bold: face(`${n}-Bold`),
  });
  return {
    APP_CARD_FONT_ASSETS: {
      "google-sans": set("GoogleSans"),
      "inter-tight": set("InterTight"),
      "mona-sans": set("MonaSans"),
    },
  };
});

import {
  isOpenUiCardFontReady,
  loadOpenUiCardFont,
  resetOpenUiCardFontsForTest,
} from "./useOpenUiCardFonts";

beforeEach(() => {
  harness.os = "android";
  harness.loadAsync.mockReset();
  resetOpenUiCardFontsForTest();
});

it("registers only the requested app's three weights, once, on Android", async () => {
  harness.loadAsync.mockResolvedValue(undefined);
  expect(isOpenUiCardFontReady("google-sans")).toBe(false);
  await Promise.all([loadOpenUiCardFont("google-sans"), loadOpenUiCardFont("google-sans")]);
  await loadOpenUiCardFont("google-sans");
  expect(harness.loadAsync).toHaveBeenCalledTimes(1);
  expect(Object.keys(harness.loadAsync.mock.calls[0]![0]).toSorted()).toEqual([
    "GoogleSans-Bold",
    "GoogleSans-Medium",
    "GoogleSans-Regular",
  ]);
  expect(isOpenUiCardFontReady("google-sans")).toBe(true);
  expect(isOpenUiCardFontReady("mona-sans")).toBe(false);
});

it("keeps the system fallback and allows a retry when the load fails", async () => {
  harness.loadAsync.mockRejectedValueOnce(new Error("no asset")).mockResolvedValue(undefined);
  await loadOpenUiCardFont("inter-tight");
  expect(isOpenUiCardFontReady("inter-tight")).toBe(false);
  await loadOpenUiCardFont("inter-tight");
  expect(isOpenUiCardFontReady("inter-tight")).toBe(true);
});

it("does nothing off Android, where the plugin embeds the faces", async () => {
  harness.os = "ios";
  expect(isOpenUiCardFontReady("mona-sans")).toBe(true);
  await loadOpenUiCardFont("mona-sans");
  expect(harness.loadAsync).not.toHaveBeenCalled();
});
