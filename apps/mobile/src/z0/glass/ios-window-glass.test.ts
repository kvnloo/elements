import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const secureItems = new Map<string, string>();
let fakeNative: Record<string, ReturnType<typeof vi.fn>> | null = null;
const eventListeners = new Map<
  string,
  (event: { readonly colors?: string; readonly uri?: string }) => void
>();

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => fakeNative,
}));

vi.mock("expo-secure-store", () => ({
  getItem: (key: string) => secureItems.get(key) ?? null,
  setItem: (key: string, value: string) => {
    secureItems.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    secureItems.delete(key);
  },
}));

async function loadIosModule() {
  vi.resetModules();
  return import("./native-window-glass.ios");
}

describe("iOS window glass and Pywal bridge", () => {
  beforeEach(() => {
    secureItems.clear();
    eventListeners.clear();
    fakeNative = null;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("exposes glass availability without system wallpaper access when native module is absent", async () => {
    const mod = await loadIosModule();
    expect(mod.isWindowGlassAvailable).toBe(true);
    expect(mod.isSystemWallpaperSupported).toBe(false);
    await expect(mod.setWindowGlass(true, 24)).resolves.toEqual({
      blurSupported: true,
      showsWallpaper: false,
    });
    await expect(mod.readWindowGlassState()).resolves.toEqual({
      blurSupported: true,
      showsWallpaper: false,
    });
    await expect(mod.extractWallpaperColors()).resolves.toBeNull();
  });

  it("persists Pywal desktop colors via SecureStore fallback and notifies subscribers", async () => {
    const mod = await loadIosModule();
    const seen: string[] = [];
    const unsubscribe = mod.subscribeDesktopColors((json) => seen.push(json));

    const payload = JSON.stringify({
      surface: "#181f23",
      onSurface: "#d1deda",
      primary: "#c8be72",
    });
    expect(mod.saveDesktopColors(payload)).toBe(true);
    expect(mod.readDesktopColorsJson()).toBe(payload);
    expect(seen).toEqual([payload]);

    mod.clearDesktopColors();
    expect(mod.readDesktopColorsJson()).toBeNull();
    unsubscribe();
  });

  it("forwards image color extraction and backdrop photo updates to T3WindowGlass on iOS", async () => {
    const extracted = JSON.stringify({
      surface: "121417",
      onSurface: "ece6da",
      primary: "d7b986",
    });
    fakeNative = {
      setGlass: vi.fn(async () => ({ blurSupported: true, showsWallpaper: false })),
      state: vi.fn(async () => ({ blurSupported: true, showsWallpaper: false })),
      readDesktopColors: vi.fn(() => null),
      saveDesktopColors: vi.fn(() => true),
      clearDesktopColors: vi.fn(),
      extractWallpaperColors: vi.fn(async () => null),
      extractColorsFromImageUri: vi.fn(async () => extracted),
      readBackdropPhotoUri: vi.fn(() => "file:///Documents/z0-backdrop.jpg"),
      clearBackdropPhotoUri: vi.fn(),
      addListener: vi.fn((event, listener) => {
        eventListeners.set(event, listener);
        return { remove: vi.fn() };
      }),
    };

    const mod = await loadIosModule();
    const photoUpdates: Array<string | null> = [];
    const unsubPhoto = mod.subscribeBackdropPhotoUri((uri) => photoUpdates.push(uri));

    await expect(mod.extractColorsFromImageUri("file:///tmp/photo.jpg")).resolves.toBe(extracted);
    expect(fakeNative.extractColorsFromImageUri).toHaveBeenCalledWith("file:///tmp/photo.jpg");
    expect(mod.readBackdropPhotoUri()).toBe("file:///Documents/z0-backdrop.jpg");
    expect(photoUpdates).toEqual(["file:///Documents/z0-backdrop.jpg"]);

    mod.clearBackdropPhotoUri();
    expect(fakeNative.clearBackdropPhotoUri).toHaveBeenCalledTimes(1);
    unsubPhoto();
  });

  it("exports every shared bridge function so the wallpaper atom is safe on iOS", async () => {
    const ios = await loadIosModule();
    const shared = await import("./native-window-glass");
    for (const name of Object.keys(shared)) {
      expect(ios, name).toHaveProperty(name);
    }
    await expect(ios.peekWallpaperColors()).resolves.toBeNull();
    const listener = vi.fn();
    const unsubscribe = ios.subscribeWallpaperColors(listener);
    expect(() => unsubscribe()).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });
});
